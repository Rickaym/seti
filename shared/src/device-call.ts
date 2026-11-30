import { z } from 'zod'

/** The Android app's hold of an EA call; API-22 in docs/protocol.md specifies these routes. */
export const DEVICE_CALL_PATH = '/api/devices/call'
export const DEVICE_CALL_HANGUP_PATH = '/api/devices/call/hangup'
export const DEVICE_CALL_RELEASE_PATH = '/api/devices/call/release'
export const CALL_HOLD_PATH = '/api/devices/call/hold'

/** A hold counts as running while its app asked about the call within this many seconds. */
export const CALL_HOLD_FRESH_S = 30

/** Each poll says whether the app may show its notification, so the page can say so. */
export const deviceCallQuery = z.object({ notifies: z.enum(['on', 'off']).optional() })
export type DeviceCallQuery = z.input<typeof deviceCallQuery>

/** What the app's service reads: whether the EA still has a live call. */
export interface DeviceCall {
  live: boolean
}

/** The EA's own answer about its call. */
export const eaCallAnswer = z.object({ live: z.boolean() })

/** The page's view of the hold, from the app's last poll. */
export interface CallHold {
  held: boolean
  device: string | null
  notifies: boolean | null
}
