/** A prompt that asks the fake to have its first turn stopped by the five-hour plan limit. */
export const planLimitPrompt = (name: string) => `Please run into the plan limit as ${name.replaceAll(' ', '-')}`
const PLAN_LIMIT = /run into the plan limit as (\S+)/

/** The words Claude Code ends such a turn with. */
export const PLAN_LIMIT_TEXT = "You've hit your limit, resets 2pm"

/** How far ahead the refused window resets, so no test sees Seti continue the agent by itself. */
const RESET_AHEAD_S = 2 * 3600

type Emit = (m: Record<string, unknown> & { type: string }) => void

/** Names the limit stopped once; the server keeps this module, so a retry of one goes through. */
const limitedOnce = new Set<string>()

/**
 * Plays a turn a plan limit stops, as Claude Code reports one: the window's rejection with its
 * reset, the error message and an error result. Returns false when the prompt is not one.
 */
export function playPlanLimit(prompt: string, emit: Emit): boolean {
  const name = PLAN_LIMIT.exec(prompt)?.[1]
  if (name === undefined || limitedOnce.has(name)) {
    return false
  }
  limitedOnce.add(name)
  const resetsAt = Math.floor(Date.now() / 1000) + RESET_AHEAD_S
  emit({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour', resetsAt } })
  emit({
    type: 'assistant',
    parent_tool_use_id: null,
    error: 'rate_limit',
    message: { role: 'assistant', model: 'claude-fake', content: [{ type: 'text', text: PLAN_LIMIT_TEXT }] },
  })
  emit({
    type: 'result',
    subtype: 'success',
    is_error: true,
    result: PLAN_LIMIT_TEXT,
    api_error_status: 429,
    errors: [],
    total_cost_usd: 0,
    duration_ms: 1,
    num_turns: 1,
  })
  return true
}
