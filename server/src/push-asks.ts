import type { Task } from '@seti/shared'
import { askRuleHolds, userRuleAllows } from './ask-rule-held.js'
import { noteAllowedCall } from './call-allowed.js'
import { grantCall } from './egress-grants.js'
import { namedWrites, outsidePushes, outsideText, type OutsidePush } from './outward-push.js'
import { askAboutPush } from './permission-requests.js'

/** What the agent's push hook returns: nothing to add, or the user's refusal. */
type PushOutput =
  | Record<string, never>
  | {
      hookSpecificOutput: { hookEventName: 'PreToolUse'; permissionDecision: 'deny'; permissionDecisionReason: string }
    }

/** The reason line of a request about these pushes, one clause each. */
export const pushReason = (pushes: readonly OutsidePush[]): string => [...new Set(pushes.map(outsideText))].join('; ')

/** The owners a `PushTo` rule would let through for these pushes. */
const ownersOf = (pushes: readonly OutsidePush[]) => pushes.flatMap((push) => (push.owner === null ? [] : [push.owner]))

/**
 * Grants the GitHub writes a Claude agent's command names to its proxy until the call ends, then
 * holds a command that pushes, forks or writes outside the user's organisations until the user
 * answers, and answers what the agent's push hook returns. When one of the user's
 * Ask rules holds the same call, the one request says so and follows its rules; the yes is noted,
 * so the runtime's own check of that rule does not ask again. Deny rules still refuse it after.
 */
export async function pushCall(
  task: Task,
  call: { tool: string; id?: string | undefined; input: Record<string, unknown>; cwd: string },
  signal: AbortSignal,
): Promise<PushOutput> {
  const command = call.input.command
  if (typeof command !== 'string' || command === '') {
    return {}
  }
  const writes = await namedWrites(task, command, call.cwd)
  if (call.id !== undefined && writes.length > 0) {
    const ruled = (await userRuleAllows(task, call.tool, call.input, call.id)) ? 'rule' : null
    grantCall(task.id, call.id, { writes, ruled })
  }
  const pushes = await outsidePushes(task, command, call.cwd)
  if (pushes.length === 0) {
    return {}
  }
  const ruled = await askRuleHolds(task.id, call.tool, call.input, { toolUseID: call.id ?? '' }).catch(() => null)
  const asked = {
    tool: call.tool,
    callId: call.id,
    input: call.input,
    reason: ruled === null ? pushReason(pushes) : `${pushReason(pushes)}. ${ruled}`,
    owners: ownersOf(pushes),
    shell: { command, cwd: call.cwd },
    askRule: ruled !== null,
  }
  const answer = await askAboutPush(task.id, asked, [signal])
  if (answer.behavior !== 'deny') {
    if (call.id !== undefined) {
      grantCall(task.id, call.id, { writes, ruled: 'answer' })
    }
    noteAllowedCall(task.id, call.id, call.input)
    return {}
  }
  const refused: PushOutput = {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: answer.message,
    },
  }
  return refused
}
