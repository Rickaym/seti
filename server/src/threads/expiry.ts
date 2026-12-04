import type { FollowedThread, FollowLifetime } from '@seti/shared'

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS

/** How long a follow of each lifetime but Kept waits after its last message, and lasts at most. */
export const LIFETIME_LIMITS: Readonly<Record<Exclude<FollowLifetime, 'kept'>, { quiet: number; age: number }>> = {
  day: { quiet: DAY_MS, age: 7 * DAY_MS },
  week: { quiet: 7 * DAY_MS, age: 30 * DAY_MS },
}

/** How long after an agent writes in a chat, or a reply reaches it, any message there does too. */
export const CHAT_OPEN_MS = 30 * 60_000

/** The end of a chat's open window that starts at `at`. */
export const openUntil = (at: string): string => new Date(Date.parse(at) + CHAT_OPEN_MS).toISOString()

/** How long Seti keeps a routed reply's record. */
export const REPLY_KEEP_MS = LIFETIME_LIMITS.day.age

const after = (at: string, ms: number) => Date.parse(at) + ms

type Timed = Pick<FollowedThread, 'last_activity_at' | 'created_at' | 'lifetime'>

/** When a follow ends unless a message in its thread renews it; null for a kept one (THR-5). */
export function followEndsAt(follow: Timed): string | null {
  if (follow.lifetime === 'kept') {
    return null
  }
  const { quiet, age } = LIFETIME_LIMITS[follow.lifetime]
  const last = follow.last_activity_at > follow.created_at ? follow.last_activity_at : follow.created_at
  return new Date(Math.min(after(last, quiet), after(follow.created_at, age))).toISOString()
}
