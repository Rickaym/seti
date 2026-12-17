/**
 * How often masters may log in. One agent's master of one host logs in no sooner than `gapMs`
 * after its last login and at most `count` times in any `windowMs`; all agents' masters of one
 * host on this node together at most `hostCount` times in that window. A host that takes one
 * session per connection needs a login per use, so the limits count logins, not ends.
 */
/** One agent's logins to one host in any ten minutes; the one number to change for that limit. */
const AGENT_LOGINS_PER_WINDOW = 6

export const loginLimits = { gapMs: 10_000, windowMs: 600_000, count: AGENT_LOGINS_PER_WINDOW, hostCount: 20 }

/** The logins still inside the window, oldest first. */
export const recentLogins = (times: readonly number[], now: number) =>
  times.filter((at) => now - at < loginLimits.windowMs)

/** When the window lets the next login start, given `count` allowed in it: `now` when it may. */
function afterWindow(times: readonly number[], now: number, count: number): number {
  const recent = recentLogins(times, now)
  const oldest = recent.at(-count)
  return recent.length < count || oldest === undefined ? now : oldest + loginLimits.windowMs
}

/** When one agent's next login to a host may start: `now` when it may start at once. */
function nextLoginAt(times: readonly number[], now: number): number {
  const last = recentLogins(times, now).at(-1)
  const afterGap = last === undefined ? now : Math.max(now, last + loginLimits.gapMs)
  return Math.max(afterGap, afterWindow(times, now, loginLimits.count))
}

/** When the next login to a host by any agent on this node may start. */
const nextHostLoginAt = (times: readonly number[], now: number) => afterWindow(times, now, loginLimits.hostCount)

/** Every agent's logins to each host on this node, by alias, for the limit across agents. */
const hostLogins = new Map<string, number[]>()

export function noteHostLogin(alias: string, at: number): void {
  hostLogins.set(alias, [...recentLogins(hostLogins.get(alias) ?? [], at), at])
}

/** When the limits let an agent's next login to `alias` start, and whether the host's holds it. */
export function nextLogin(own: readonly number[], alias: string): { at: number; host: boolean } {
  const now = Date.now()
  const mine = nextLoginAt(own, now)
  const all = nextHostLoginAt(hostLogins.get(alias) ?? [], now)
  return { at: Math.max(mine, all), host: all > mine }
}

/** One login per host at a time on this node, across every agent, so a refusal stops the rest. */
const hostLocks = new Map<string, Promise<void>>()

export async function withHostLock<T>(alias: string, run: () => Promise<T>): Promise<T> {
  const last = hostLocks.get(alias) ?? Promise.resolve()
  const next = last.then(run, run)
  hostLocks.set(
    alias,
    next.then(
      () => undefined,
      () => undefined,
    ),
  )
  return next
}
