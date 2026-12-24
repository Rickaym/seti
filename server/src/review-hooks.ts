import type { HookJSONOutput } from '@anthropic-ai/claude-agent-sdk'
import type { Task } from '@seti/shared'
import { storedRuleAllowing } from './ask-rule-held.js'
import { noteRuleAllowed, takeAllowedCall } from './call-allowed.js'
import { askForReview } from './permission-requests.js'
import { permissionSettings } from './session-options.js'
import { permissionRules } from './store/permissions.js'

/** Whether a rule names the MCP tool: the tool itself, or its server, bare or as server__*. */
export function namesTool(rule: string, tool: string): boolean {
  const server = rule.endsWith('__*') ? rule.slice(0, -3) : rule
  return rule === tool || tool.startsWith(`${server}__`)
}

const storedRules = async (taskId: string) => [
  ...(await permissionRules.list(null)),
  ...(await permissionRules.list(taskId)),
]

async function reviewed(taskId: string, tool: string): Promise<boolean> {
  return (await storedRules(taskId)).some((rule) => rule.behavior === 'review' && namesTool(rule.rule, tool))
}

interface ReviewCall {
  tool: string
  id?: string | undefined
  input: Record<string, unknown>
}

/** The user's answer to a call a review rule holds; null when none does or a deny rule wins. */
async function reviewAnswer(task: Task, { tool, id, input }: ReviewCall, signal: AbortSignal) {
  if (!(await reviewed(task.id, tool)) || (await permissionSettings(task)).deny.some((rule) => namesTool(rule, tool))) {
    return null
  }
  return askForReview(task.id, { tool, callId: id, input }, [signal])
}

/**
 * Notes the Allow rule the user keeps in Seti that lets a call no review holds run, so a plain
 * confirmation its server asks for during it can say yes; any doubt leaves the question to them.
 */
async function noteOwnRule(task: Task, { tool, id, input }: ReviewCall): Promise<void> {
  if (id === undefined) {
    return
  }
  const named = (await storedRules(task.id)).some((rule) => rule.behavior === 'allow' && namesTool(rule.rule, tool))
  const rule = named ? await storedRuleAllowing(task, { tool, input, id }) : null
  if (rule !== null) {
    noteRuleAllowed(task.id, id, rule)
  }
}

const decide = (
  permissionDecision: 'allow' | 'deny',
  extra: { permissionDecisionReason?: string; updatedInput?: Record<string, unknown>; additionalContext?: string },
): HookJSONOutput => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision, ...extra } })

/**
 * Holds an MCP call a review rule names until the user allows it, with their edits, or denies it,
 * and answers what the agent's review hook returns; as a hook it asks in Bypass too. A call the
 * agent's deny rules refuse is left to them, never reviewed. When the user's edits ran, the hook
 * adds Seti's note of them, which the agent reads right after the call's result.
 */
export async function reviewCall(task: Task, call: ReviewCall, signal: AbortSignal): Promise<HookJSONOutput> {
  const answer = await reviewAnswer(task, call, signal)
  if (answer === null) {
    await noteOwnRule(task, call).catch(() => undefined)
    return {}
  }
  const { result, note } = answer
  if (result.behavior === 'deny') {
    return decide('deny', { permissionDecisionReason: result.message })
  }
  const updatedInput = result.updatedInput ?? call.input
  return decide('allow', note === undefined ? { updatedInput } : { updatedInput, additionalContext: note })
}

/**
 * The answer to a call a review rule holds when the runtime asks about it, as the ask rule a
 * review rule hands it makes it: the call the user just allowed in the review hook runs, and one
 * no hook held is held for review now. Null when no review rule holds the call.
 */
export async function reviewAsked(task: Task, call: ReviewCall & { id: string }, signal: AbortSignal) {
  if (!call.tool.startsWith('mcp__') || !(await reviewed(task.id, call.tool))) {
    return null
  }
  if (takeAllowedCall(task.id, call.id, call.input)) {
    return { result: { behavior: 'allow' as const, updatedInput: call.input } }
  }
  return reviewAnswer(task, call, signal)
}
