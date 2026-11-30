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
    return 'asked at call start'
  }
  if (!link.appHolds) {
    return 'not asked'
  }
  return link.userStarted ? 'not asked (notifications off)' : 'not asked (Seti joined on its own)'
}

/** One line per link, for Settings; empty before the first call in this tab. */
export function chainLines(link: CallChain | null): string[] {
  if (link === null) {
    return []
  }
  return [
    `${link.appHolds ? 'App notifications' : 'Notifications'}: ${PERMISSION_TEXT[link.notifications]}`,
    `Call notice: ${link.notice ? 'shown' : 'not shown'}`,
    `App hold: ${link.appHolds ? 'supported' : 'not in this app'}`,
    `Mic service: ${holdText(link)}`,
  ]
}
