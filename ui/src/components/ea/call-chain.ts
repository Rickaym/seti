import type { CallHold } from '@seti/shared'
import { useSyncExternalStore } from 'react'

/** What each link that keeps the microphone in the background did on the last call. */
export interface CallChain {
  /** The site's permission; in the Android app it is the app's own. */
  notifications: NotificationPermission | 'unsupported'
  /** The page showed the call's notification and found it shown. */
  notice: boolean
  /** The Android app said it can hold a call's microphone. */
  appHolds: boolean
  /** The page asked the app to start its microphone service at call start. */
  holdAsked: boolean
  /** The user started the call, rather than Seti joining it on its own. */
  userStarted: boolean
}

let chain: CallChain | null = null
const listeners = new Set<() => void>()

function publish(next: CallChain): void {
  chain = next
  for (const listener of listeners) {
    listener()
  }
}

export function startChain(start: Omit<CallChain, 'notice'>): void {
  publish({ ...start, notice: false })
}

/** The page asked the app to hold the call on the user's first tap after Seti joined it. */
export function holdAsked(): void {
  if (chain !== null && !chain.holdAsked) {
    publish({ ...chain, holdAsked: true })
  }
}

export function noticeShown(): void {
  if (chain !== null && !chain.notice) {
    publish({ ...chain, notice: true })
  }
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const useCallChain = (): CallChain | null => useSyncExternalStore(subscribe, () => chain)

const PERMISSION_TEXT = {
  granted: 'allowed',
  denied: 'blocked',
  default: 'not asked',
  unsupported: 'not supported',
} as const

function holdText(link: CallChain): string {
  if (link.holdAsked) {
    return link.userStarted ? 'asked at call start' : 'asked on the next tap'
  }
  if (!link.appHolds) {
    return 'not asked'
  }
  return link.userStarted ? 'not asked (notifications off)' : 'waiting for a tap (Seti joined on its own)'
}

const BLOCKED = 'not shown (notifications blocked)'

/** The call's notification; null when Seti cannot know or none is due. */
function noticeText(link: CallChain, hold: CallHold | null, pageNotices: boolean): string | null {
  if (link.notice) {
    return 'shown'
  }
  if (link.appHolds) {
    if (hold?.held === true && hold.notifies !== null) {
      return hold.notifies ? 'shown by the app' : BLOCKED
    }
    return link.notifications === 'denied' ? BLOCKED : null
  }
  if (!pageNotices) {
    return null
  }
  return link.notifications === 'granted'
    ? 'not shown'
    : `not shown (notifications ${PERMISSION_TEXT[link.notifications]})`
}

function appLines(link: CallChain, hold: CallHold | null): string[] {
  const lines = ['App hold: supported', `Mic service: ${holdText(link)}`]
  if (hold !== null) {
    lines.push(`App holds it now: ${hold.held ? (hold.device ?? 'yes') : 'no'}`)
  }
  return lines
}

/** One line per link, for Settings; without the app, only what this page itself does. */
export function chainLines(link: CallChain | null, hold: CallHold | null = null, pageNotices = false): string[] {
  if (link === null) {
    return []
  }
  const notice = noticeText(link, hold, pageNotices)
  const lines =
    link.appHolds || pageNotices
      ? [`${link.appHolds ? 'App notifications' : 'Notifications'}: ${PERMISSION_TEXT[link.notifications]}`]
      : []
  if (notice !== null) {
    lines.push(`Call notice: ${notice}`)
  }
  return [...lines, ...(link.appHolds ? appLines(link, hold) : ['App hold: no Seti app'])]
}
