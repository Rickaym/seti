import { ANDROID_HOLD_PARAM, ANDROID_HOLD_URL, ANDROID_HOLD_VALUE } from '@seti/shared'
import { startChain } from './call-chain'

const KEY = 'seti.android-holds-call'

type Marks = Pick<Storage, 'getItem' | 'setItem'>

/** Whether the page runs in a Seti app that holds calls; the mark outlives reloads in its tab. */
export function appHoldsCalls(url: URL, marks: Marks | null): boolean {
  try {
    if (url.searchParams.get(ANDROID_HOLD_PARAM) === ANDROID_HOLD_VALUE) {
      marks?.setItem(KEY, '1')
      return true
    }
    return marks?.getItem(KEY) === '1'
  } catch {
    return url.searchParams.get(ANDROID_HOLD_PARAM) === ANDROID_HOLD_VALUE
  }
}

function tabStorage(): Storage | null {
  try {
    return window.sessionStorage
  } catch {
    return null
  }
}

const holds = typeof window !== 'undefined' && appHoldsCalls(new URL(window.location.href), tabStorage())

const permission = (): NotificationPermission | 'unsupported' =>
  'Notification' in window ? Notification.permission : 'unsupported'

/** Opens the app's call holder in the tap that starts a call; it needs Seti in front. */
export function holdCallInApp(userStarted: boolean): void {
  const notifications = permission()
  const holdAsked = holds && userStarted && notifications === 'granted'
  startChain({ notifications, appHolds: holds, holdAsked, userStarted })
  if (holdAsked) {
    window.location.href = ANDROID_HOLD_URL
  }
}
