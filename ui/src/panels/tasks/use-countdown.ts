import type { PermissionRequest } from '@seti/shared'
import { useNow } from '@/hooks/useNow'
import { durationLabel } from '@/lib/time'

const MINUTE_MS = 60_000
/** Closer than this, the countdown shows on the card; before, it waits in the card's info. */
const NEAR_MS = 10 * MINUTE_MS

/** How long until the request times out: "42m", "2h 5m", or "under 1m" at the end. */
export const timeLeftLabel = (ms: number): string => (ms < MINUTE_MS ? 'under 1m' : durationLabel(ms))

export const deniesAt = (at: Date) =>
  `Seti denies this at ${at.toLocaleString()} if nobody answers. The agent is told it timed out and goes on.`

interface TimeLeft {
  at: Date
  left: number
  /** Whether the deadline is close enough to show on the card. */
  near: boolean
}

/** When Seti denies the unanswered request and how long that is from now; null while off. */
export function useTimeLeft(request: PermissionRequest): TimeLeft | null {
  const now = useNow(request.timeout_at !== null, 15_000)
  if (request.timeout_at === null) {
    return null
  }
  const at = new Date(request.timeout_at)
  const left = at.getTime() - now
  return { at, left, near: left <= NEAR_MS }
}

/** The countdown as a line of the card's info while the deadline is still far; else null. */
export function useCountdownLine(request: PermissionRequest): string | null {
  const time = useTimeLeft(request)
  if (time === null || time.near) {
    return null
  }
  return `Denies in ${timeLeftLabel(time.left)}. ${deniesAt(time.at)}`
}
