import { ANDROID_HOLD_PARAM, ANDROID_HOLD_URL, ANDROID_HOLD_VALUE, ANDROID_NOTIFY_PARAM } from '@seti/shared'
import { BACKGROUND_LINE } from './away'
import { startChain } from './call-chain'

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

const app = typeof window === 'undefined' ? null : appHold(new URL(window.location.href), tabStorage())

/** Notifications as they really are: in the app, its own permission, which the page cannot see. */
export function notifications(hold: AppHold | null = app): NotificationPermission | 'unsupported' {
  if (hold !== null && hold.notifies !== null) {
    return hold.notifies ? 'granted' : 'denied'
  }
  return 'Notification' in window ? Notification.permission : 'unsupported'
}

export const APP_NOTIFY_OFF_LINE =
  'The EA cannot hear you in the background until you allow notifications for the Seti app: Android Settings, Apps, Seti, Notifications'

/** The call card's line about the background, or null when the app holds the microphone. */
export function backgroundLine(silences: boolean, hold: AppHold | null = app): string | null {
  if (hold?.notifies === true) {
    return null
  }
  if (hold?.notifies === false) {
    return APP_NOTIFY_OFF_LINE
  }
  return silences ? BACKGROUND_LINE : null
}

/** Opens the app's call holder in the tap that starts a call; it needs Seti in front. */
export function holdCallInApp(userStarted: boolean): void {
  const allowed = notifications()
  const holdAsked = app !== null && userStarted && allowed === 'granted'
  startChain({ notifications: allowed, appHolds: app !== null, holdAsked, userStarted })
  if (holdAsked) {
    window.location.href = ANDROID_HOLD_URL
  }
}
