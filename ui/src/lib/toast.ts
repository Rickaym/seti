import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'

/** How a notice reads at a glance; a failure stays until dismissed, whatever it asked for. */
export type NoticeTone = 'info' | 'success' | 'warning' | 'failure'

/** A button on a notice. One that acts waits for the notice to stand still; Open does not. */
export interface ToastAction {
  label: string
  onClick: () => void
  icon?: LucideIcon
  /** False for buttons that only show something, such as Open or Reload, which act at once. */
  arms?: boolean
}

export interface ToastOptions {
  /** A notice raised again with the same id replaces the shown one instead of adding another. */
  id?: string
  description?: ReactNode
  /** Milliseconds before it leaves; Infinity keeps it. Failures always stay. */
  duration?: number
  action?: ToastAction | undefined
  actions?: readonly ToastAction[]
  /** Runs when the notice is dismissed by the user or by code, not when it leaves by itself. */
  onDismiss?: () => void
  /** The kind as the header names it, such as Finished; the tone's own label otherwise. */
  label?: string
  icon?: LucideIcon
  /** Who it is about, such as the agent's name; shown in the header. */
  source?: string
  /** The agent it is about: it shows only in that agent's workspace and while it is off screen. */
  taskId?: string
  workspaceId?: string | null
  /** When the event happened, for its age and its place in the stack; now by default. */
  at?: string
  /** Unused; every notice has a dismiss button. Kept so existing calls need no change. */
  closeButton?: boolean
  /** The screen already shows it, as a moved switch or a copy check does; a phone skips it. */
  phoneQuiet?: boolean
  /** The notice in plain words where its title is not text, for a phone's one line. */
  line?: string
}

/** One notice in the stack. */
export interface ToastNotice {
  key: string
  tone: NoticeTone
  title: ReactNode
  description: ReactNode
  label: string | null
  icon: LucideIcon | null
  source: string | null
  taskId: string | null
  workspaceId: string | null
  actions: readonly ToastAction[]
  at: string
  /** How many times the same kind was raised about the same subject while it showed. */
  count: number
  /** When it leaves by itself, as epoch milliseconds; null keeps it until dismissed. */
  leavesAt: number | null
  onDismiss: (() => void) | null
  phoneQuiet: boolean
  line: string | null
}

/** How long a success or info notice without an action stays. */
export const TOAST_MS = 4000
/** How long one with an action, such as Undo or Open, stays for the user to reach it. */
export const ACTION_MS = 10_000
/** How often a running stack looks for notices whose time ran out. */
const TICK_MS = 250

let notices: readonly ToastNotice[] = []
let pausedAt: number | null = null
let held: () => boolean = () => false
let ticker: ReturnType<typeof setInterval> | undefined
let serial = 0
const listeners = new Set<() => void>()

function publish(next: readonly ToastNotice[]): void {
  notices = next
  for (const listener of listeners) {
    listener()
  }
  syncTicker()
}

/** While held, notes when the hold began; once it ends, gives every notice that time back. */
function holding(now: number): boolean {
  if (held()) {
    pausedAt ??= now
    return true
  }
  if (pausedAt !== null) {
    const gap = now - pausedAt
    pausedAt = null
    notices = notices.map((notice) =>
      notice.leavesAt === null ? notice : { ...notice, leavesAt: notice.leavesAt + gap },
    )
  }
  return false
}

function expire(): void {
  const now = Date.now()
  if (holding(now)) {
    return
  }
  const kept = notices.filter((notice) => notice.leavesAt === null || notice.leavesAt > now)
  if (kept.length !== notices.length) {
    publish(kept)
  }
}

function syncTicker(): void {
  const timed = notices.some((notice) => notice.leavesAt !== null)
  if (timed && ticker === undefined) {
    ticker = setInterval(expire, TICK_MS)
  } else if (!timed && ticker !== undefined) {
    clearInterval(ticker)
    ticker = undefined
  }
}

function leavesAt(tone: NoticeTone, options: ToastOptions, actions: readonly ToastAction[], now: number) {
  if (tone === 'failure') {
    return null
  }
  const duration = options.duration ?? (actions.length > 0 ? ACTION_MS : TOAST_MS)
  return Number.isFinite(duration) ? now + duration : null
}

/** Repeats of one kind about one subject share a key, so they collapse into one with a count. */
function repeatKey(tone: NoticeTone, title: ReactNode, options: ToastOptions): string | null {
  if (typeof title !== 'string') {
    return null
  }
  const subject = options.taskId ?? `${options.source ?? ''}:${title}`
  return `repeat:${tone}:${options.label ?? ''}:${subject}`
}

/** The notice's age and count: a repeat restarts its age and counts up; a replacement keeps both. */
function history(was: ToastNotice | undefined, repeat: boolean, at: string): Pick<ToastNotice, 'at' | 'count'> {
  if (was === undefined) {
    return { at, count: 1 }
  }
  return repeat ? { at, count: was.count + 1 } : { at: was.at, count: was.count }
}

/** What the notice says about itself beyond its title, with nulls for what was not given. */
const about = (options: ToastOptions) => ({
  description: options.description ?? null,
  label: options.label ?? null,
  icon: options.icon ?? null,
  source: options.source ?? null,
  taskId: options.taskId ?? null,
  workspaceId: options.workspaceId ?? null,
  phoneQuiet: options.phoneQuiet === true,
  line: options.line ?? null,
})

function raise(tone: NoticeTone, title: ReactNode, options: ToastOptions = {}): string {
  const now = Date.now()
  const actions = [...(options.action === undefined ? [] : [options.action]), ...(options.actions ?? [])]
  const repeat = options.id === undefined ? repeatKey(tone, title, options) : null
  serial += 1
  const key = options.id ?? repeat ?? `toast:${String(serial)}`
  const was = notices.find((notice) => notice.key === key)
  const notice: ToastNotice = {
    key,
    tone,
    title,
    ...about(options),
    actions,
    ...history(was, repeat !== null, options.at ?? new Date(now).toISOString()),
    leavesAt: leavesAt(tone, options, actions, now),
    onDismiss: options.onDismiss ?? null,
  }
  publish(was === undefined ? [...notices, notice] : notices.map((each) => (each.key === key ? notice : each)))
  return key
}

/** Removes one notice, or every notice without a key, and runs their dismiss callbacks. */
function dismiss(key?: string): void {
  const gone = notices.filter((notice) => key === undefined || notice.key === key)
  if (gone.length === 0) {
    return
  }
  publish(notices.filter((notice) => !gone.includes(notice)))
  for (const notice of gone) {
    notice.onDismiss?.()
  }
}

/** Removes a notice whose action ran, without its dismiss callback, as an answered one goes. */
export function settleToast(key: string): void {
  publish(notices.filter((notice) => notice.key !== key))
}

/** Raises a notice in the one notification stack; the same calls sonner took. */
export const toast = Object.assign((title: ReactNode, options?: ToastOptions) => raise('info', title, options), {
  success: (title: ReactNode, options?: ToastOptions) => raise('success', title, options),
  info: (title: ReactNode, options?: ToastOptions) => raise('info', title, options),
  warning: (title: ReactNode, options?: ToastOptions) => raise('warning', title, options),
  error: (title: ReactNode, options?: ToastOptions) => raise('failure', title, options),
  dismiss,
})

/** The notices and a listener for each change, for `useSyncExternalStore`. */
export const toastNotices = {
  subscribe: (listener: () => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  },
  get: (): readonly ToastNotice[] => notices,
}

/** Holds every notice's time while `check` says the user is on the stack; null lets it run. */
export function holdToasts(check: (() => boolean) | null): void {
  held = check ?? (() => false)
}
