import { CALL_HOLD_FRESH_S, type CallHold } from '@seti/shared'

/** The app's last poll about the call it holds; Seti has one user, so one hold at a time. */
interface Beat {
  deviceId: string
  device: string
  notifies: boolean | null
  at: number
}

let beat: Beat | null = null

const fresh = (now: number): Beat | null => (beat !== null && now - beat.at <= CALL_HOLD_FRESH_S * 1000 ? beat : null)

/** Records a poll; true when it starts a hold that was not running. */
export function recordBeat(next: Omit<Beat, 'at'>, now = Date.now()): boolean {
  const started = fresh(now)?.deviceId !== next.deviceId
  beat = { ...next, at: now }
  return started
}

/** Ends the device's hold; false when it held none. */
export function releaseHold(deviceId: string): boolean {
  if (beat?.deviceId !== deviceId) {
    return false
  }
  beat = null
  return true
}

export function callHold(now = Date.now()): CallHold {
  const current = fresh(now)
  return current === null
    ? { held: false, device: null, notifies: null }
    : { held: true, device: current.device, notifies: current.notifies }
}
