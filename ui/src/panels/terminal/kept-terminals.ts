import { useSyncExternalStore } from 'react'
import { shellStarts, stopShell } from './shells'
import { FIND_EVENT } from './terminal-find'
import { knownTerminals } from './terminal-sources'
import type { ShellTarget, ShellWhere } from './useTerminalSocket'

/** How long a terminal out of sight keeps its view and its connection. */
const PARKED_MS = 10 * 60_000
/** The most terminals kept out of sight; the one hidden longest goes first. */
const PARKED_MAX = 6

/** A kept terminal's view as its host renders it. */
interface KeptView {
  tab: ShellTarget
  /** The element the view renders into, moved from slot to slot. */
  container: HTMLDivElement
  /** A slot shows it now. */
  shown: boolean
  softKeys: boolean
  /** Counts restarts, so each one mounts a new session for a new shell. */
  run: number
}

interface Kept extends KeptView {
  slots: HTMLElement[]
  where: ShellWhere | null
  /** What had focus inside it when its slot went, to focus again in the next slot. */
  focused: HTMLElement | null
  parkedAt: number | null
}

const kept = new Map<string, Kept>()
const listeners = new Set<() => void>()
let views: readonly KeptView[] = []

function emit(): void {
  views = [...kept.values()].map(({ tab, container, shown, softKeys, run }) => ({
    tab,
    container,
    shown,
    softKeys,
    run,
  }))
  for (const listener of listeners) {
    listener()
  }
}

function dispose(entry: Kept): void {
  kept.delete(entry.tab.id)
  entry.container.remove()
  emit()
}

/** Ends the views out of sight past their time, past the cap, or of terminals no longer listed. */
function prune(): void {
  const listed = new Set(knownTerminals().map((terminal) => terminal.id))
  const now = Date.now()
  const parked = [...kept.values()].filter((entry) => entry.slots.length === 0)
  const stale = parked.filter(
    ({ tab, parkedAt }) => !listed.has(tab.id) || (parkedAt !== null && now - parkedAt >= PARKED_MS),
  )
  const rest = parked.filter((entry) => !stale.includes(entry)).sort((a, b) => (a.parkedAt ?? 0) - (b.parkedAt ?? 0))
  for (const entry of [...stale, ...rest.slice(0, Math.max(0, rest.length - PARKED_MAX))]) {
    dispose(entry)
  }
}

function park(id: string): void {
  const entry = kept.get(id)
  if (entry === undefined || entry.slots.length > 0) {
    return
  }
  entry.container.remove()
  entry.shown = false
  entry.parkedAt = Date.now()
  window.setTimeout(prune, PARKED_MS)
  prune()
  emit()
}

function release(id: string, slot: HTMLElement): void {
  const entry = kept.get(id)
  if (entry === undefined) {
    return
  }
  const active = document.activeElement
  if (active instanceof HTMLElement && entry.container.contains(active)) {
    entry.focused = active
  }
  entry.slots = entry.slots.filter((other) => other !== slot)
  const next = entry.slots.at(-1)
  if (next === undefined) {
    queueMicrotask(() => {
      park(id)
    })
  } else if (entry.container.parentElement !== next) {
    next.append(entry.container)
  }
}

function newEntry(tab: ShellTarget): Kept {
  const container = document.createElement('div')
  container.className = 'size-full'
  return {
    tab,
    container,
    shown: true,
    softKeys: false,
    run: 0,
    slots: [],
    where: null,
    focused: null,
    parkedAt: null,
  }
}

/**
 * Terminal views kept alive across the slots that show them, so moving a terminal from one
 * agent's drawer to the next keeps its xterm, connection, scrollback and focus.
 */
export const keptTerminals = {
  subscribe: (listener: () => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  },
  views: () => views,
  /** Shows the terminal in `slot`, moving its kept view there; returns the release. */
  claim: (tab: ShellTarget, slot: HTMLElement): (() => void) => {
    const entry = kept.get(tab.id) ?? newEntry(tab)
    const appeared = !kept.has(tab.id) || !entry.shown
    kept.set(tab.id, entry)
    entry.slots.push(slot)
    if (entry.container.parentElement !== slot) {
      slot.append(entry.container)
    }
    const focused = entry.focused
    entry.focused = null
    if (focused !== null && entry.container.contains(focused)) {
      focused.focus({ preventScroll: true })
    }
    if (appeared) {
      entry.shown = true
      entry.parkedAt = null
      emit()
    }
    return () => {
      release(tab.id, slot)
    }
  },
  setSoftKeys: (id: string, softKeys: boolean) => {
    const entry = kept.get(id)
    if (entry !== undefined && entry.softKeys !== softKeys) {
      entry.softKeys = softKeys
      emit()
    }
  },
  setWhere: (id: string, where: ShellWhere) => {
    const entry = kept.get(id)
    if (entry !== undefined) {
      entry.where = where
      emit()
    }
  },
  where: (id: string | null): ShellWhere | null => (id === null ? null : (kept.get(id)?.where ?? null)),
  /** Ends the kept terminal's shell and shows a new one in its place. */
  restart: async (id: string) => {
    await stopShell(id)
    shellStarts.allow(id)
    const entry = kept.get(id)
    if (entry !== undefined) {
      entry.run += 1
      emit()
    }
  },
  /** Opens find in the kept terminal's output, as its find chord does. */
  find: (id: string) => {
    const xterm = kept.get(id)?.container.querySelector('.xterm')
    xterm?.dispatchEvent(new CustomEvent(FIND_EVENT, { bubbles: true }))
  },
  /** Ends a kept view no slot shows, as another view of the same terminal opens elsewhere. */
  drop: (id: string) => {
    const entry = kept.get(id)
    if (entry?.slots.length === 0) {
      dispose(entry)
    }
  },
  prune,
}

/** Where the kept terminal's shell runs, once its server said so. */
export const useKeptWhere = (id: string | null): ShellWhere | null =>
  useSyncExternalStore(keptTerminals.subscribe, () => keptTerminals.where(id))
