/**
 * How often one agent's master of one host may log in: never sooner than `gapMs` after its last
 * login, and at most `count` logins in any `windowMs`. A host that takes one session per
 * connection needs a login per use, so the limit counts logins, not ends.
 */
export const loginLimits = { gapMs: 10_000, windowMs: 600_000, count: 10 }

/** The logins still inside the window, oldest first. */
export const recentLogins = (times: readonly number[], now: number) =>
  times.filter((at) => now - at < loginLimits.windowMs)

/** When the next login may start: `now` when it may start at once. */
export function nextLoginAt(times: readonly number[], now: number): number {
  const recent = recentLogins(times, now)
  const last = recent.at(-1)
  const afterGap = last === undefined ? now : Math.max(now, last + loginLimits.gapMs)
  const oldest = recent.at(-loginLimits.count)
  const afterWindow = recent.length < loginLimits.count || oldest === undefined ? now : oldest + loginLimits.windowMs
  return Math.max(afterGap, afterWindow)
}
