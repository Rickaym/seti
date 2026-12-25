import { ANDROID_HOLD_PARAM, ANDROID_HOLD_URL, ANDROID_HOLD_VALUE, ANDROID_NOTIFY_PARAM } from '@seti/shared'
import { BACKGROUND_LINE } from './away'
import { holdAsked, startChain } from './call-chain'

const KEY = 'seti.android-holds-call'
const NOTIFY_KEY = 'seti.android-notify'

type Marks = Pick<Storage, 'getItem' | 'setItem'>

/** The Android app that opened Seti, and its own notification permission when it reports one. */
export interface AppHold {
  notifies: boolean | null
}

const notifyOf = (value: string | null): boolean | null => (value === null || value === '' ? null : value === 'on')

/** What the app reported at launch; the report outlives reloads in its tab. */
export function appHold(url: URL, marks: Marks | null): AppHold | null {
  const launched = url.searchParams.get(ANDROID_HOLD_PARAM) === ANDROID_HOLD_VALUE
  const notify = url.searchParams.get(ANDROID_NOTIFY_PARAM)
  try {
    if (launched) {
      marks?.setItem(KEY, '1')
      marks?.setItem(NOTIFY_KEY, notify ?? '')
      return { notifies: notifyOf(notify) }
    }
    return marks?.getItem(KEY) === '1' ? { notifies: notifyOf(marks.getItem(NOTIFY_KEY)) } : null
  } catch {
    return launched ? { notifies: notifyOf(notify) } : null
  }
}

function tabStorage(): Storage | null {
  try {
    return window.sessionStorage
  } catch {
    return null
  }
}

let app = typeof window === 'undefined' ? null : appHold(new URL(window.location.href), tabStorage())

/** A launch the app routes into the running page carries the mark again, as after a restore. */
export function noteLaunch(url: URL): void {
  app = appHold(url, tabStorage()) ?? app
}

/** Native notification permission at launch, independent of the site's push permission. */
export const androidNotificationPermission = (): boolean | null => app?.notifies ?? null

/** Notifications as they really are: in the app, its own permission, which the page cannot see. */
export function notifications(hold: AppHold | null = app): NotificationPermission | 'unsupported' {
  if (hold !== null && hold.notifies !== null) {
    return hold.notifies ? 'granted' : 'denied'
  }
  return typeof Notification === 'undefined' ? 'unsupported' : Notification.permission
}

export const APP_NOTIFY_OFF_LINE =
  'The call cannot show its notification until you allow notifications for the Seti app: Android Settings, Apps, Seti, Notifications'

/** An app that reports its permission holds a call without it; an older one needs the site's. */
export const mayHold = (hold: AppHold | null = app): boolean =>
  hold !== null && (hold.notifies !== null || notifications(hold) === 'granted')

/** The call card's line about the background, or null when the app holds the microphone. */
export function backgroundLine(silences: boolean, hold: AppHold | null = app): string | null {
  if (hold !== null && hold.notifies !== null) {
    return hold.notifies ? null : APP_NOTIFY_OFF_LINE
  }
  return silences ? BACKGROUND_LINE : null
}

let pending: (() => void) | null = null

export function dropHoldAsk(): void {
  if (pending !== null) {
    document.removeEventListener('pointerup', pending, true)
    pending = null
  }
}

function askApp(): void {
  window.location.href = ANDROID_HOLD_URL
}

/** Opens the app's call holder in a tap: the one that starts the call, or the next one after. */
export function holdCallInApp(userStarted: boolean): void {
  const holds = mayHold()
  startChain({ notifications: notifications(), appHolds: app !== null, holdAsked: holds && userStarted, userStarted })
  dropHoldAsk()
  if (!holds) {
    return
  }
  if (userStarted) {
    askApp()
    return
  }
  pending = () => {
    pending = null
    holdAsked()
    askApp()
  }
  document.addEventListener('pointerup', pending, { capture: true, once: true })
}
