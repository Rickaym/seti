import type { FollowedThread } from '@seti/shared'

const HOUR_MS = 3_600_000
/** A follow ends this long after the last message in its thread, the agent's own or a reply. */
export const THREAD_QUIET_MS = 24 * HOUR_MS
/** A follow ends this long after it started, however busy its thread. */
export const THREAD_AGE_MS = 7 * 24 * HOUR_MS

const after = (at: string, ms: number) => Date.parse(at) + ms

/** When a follow ends unless a message in its thread renews it (THR-5). */
export function followEndsAt(follow: Pick<FollowedThread, 'last_activity_at' | 'created_at'>): string {
  const ends = Math.min(after(follow.last_activity_at, THREAD_QUIET_MS), after(follow.created_at, THREAD_AGE_MS))
  return new Date(ends).toISOString()
}
