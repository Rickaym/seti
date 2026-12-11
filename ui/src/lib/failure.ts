import { UNREACHABLE, type AccountStatus, type McpSessionState, type UsageWindow } from '@seti/shared'

const future = (window: UsageWindow, now: number) =>
  window.resets_at !== null && new Date(window.resets_at).getTime() > now

const resetTime = (window: UsageWindow) => new Date(window.resets_at ?? 0).getTime()

/** The binding reset: the latest of the full windows, else the soonest of a rejected event. */
export function rateLimitResetAt(account: AccountStatus | undefined, now: number = Date.now()): string | null {
  if (account === undefined) {
    return null
  }
  const event = account.rate_limit_event
  const windows = [...(account.usage?.windows ?? []), ...(event?.windows ?? [])].filter((w) => future(w, now))
  const full = windows.filter((w) => (w.utilization ?? 0) >= 100).toSorted((a, b) => resetTime(b) - resetTime(a))
  const named = event?.status === 'rejected' ? event.windows.filter((w) => future(w, now)) : []
  const pick = full[0] ?? named.toSorted((a, b) => resetTime(a) - resetTime(b))[0]
  return pick?.resets_at ?? null
}

/** Why an MCP server the agent's latest session could not use failed, in plain words. */
export function mcpFailureHint(state: McpSessionState): string | null {
  if (state.status === 'needs-auth') {
    return state.sign_in === 'none' ? 'Needs sign-in: run /mcp in claude on the host.' : 'Needs sign-in.'
  }
  if (state.status !== 'failed') {
    return null
  }
  const reason = state.reason ?? ''
  if (UNREACHABLE.test(reason)) {
    return 'Server not reachable: check it is running.'
  }
  if (/\b40[13]\b|unauthori[sz]ed|forbidden|authenticat/i.test(reason)) {
    return 'Needs sign-in.'
  }
  if (/timed? ?out|timeout|ETIMEDOUT/i.test(reason)) {
    return 'Server did not answer in time: check it is running.'
  }
  if (/ENOENT|not found|spawn/i.test(reason)) {
    return 'Server command not found: check its command in Settings, MCP servers.'
  }
  return 'Server failed to start.'
}
