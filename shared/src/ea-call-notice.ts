/** The tag of the notification a live EA call shows on Android; the Android app looks for it. */
export const EA_CALL_NOTICE_TAG = 'seti-ea-call'

/** The query value the Android app opens Seti with when it can hold a call's microphone. */
export const ANDROID_HOLD_PARAM = 'app'
export const ANDROID_HOLD_VALUE = 'call'
/** The app's own notification permission, `on` or `off`, which Seti's notifications need there. */
export const ANDROID_NOTIFY_PARAM = 'app-notify'

/** Opens the Android app's call holder, which starts its microphone service while in front. */
export const ANDROID_HOLD_URL = 'intent://hold#Intent;scheme=seti-call;package=dev.seti.android;end'

/** The buttons on that notification, as the service worker reports them to the page. */
export const EA_CALL_ACTIONS = ['ea-mute', 'ea-hang-up'] as const
export type EaCallAction = (typeof EA_CALL_ACTIONS)[number]

/** The message the service worker posts to the page when a call button is pressed. */
export interface EaCallActionMessage {
  type: 'seti:ea-call'
  action: EaCallAction
}

/** The page message for a press on the call notification, or null for any other press. */
export function eaCallActionMessage(tag: string, action: string): EaCallActionMessage | null {
  const known = EA_CALL_ACTIONS.find((name) => name === action)
  return tag === EA_CALL_NOTICE_TAG && known !== undefined ? { type: 'seti:ea-call', action: known } : null
}
