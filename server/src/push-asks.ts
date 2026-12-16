import type { Task } from '@seti/shared'
import { askRuleHolds, userRuleAllows } from './ask-rule-held.js'
import { noteAllowedCall } from './call-allowed.js'
import { grantCall } from './egress-grants.js'
import { namedWrites, outsidePushes, outsideText, type NamedWrite, type OutsidePush } from './outward-push.js'
import { askAboutHeldCall, askAboutPush } from './permission-requests.js'
import { mergeBeyondHold } from './policy/held-merge.js'
import { mergeSkipped } from './session-options.js'

/** What the agent's push hook returns: nothing to add, or the user's refusal. */
type PushOutput =
  | Record<string, never>
  | {
      hookSpecificOutput: { hookEventName: 'PreToolUse'; permissionDecision: 'deny'; permissionDecisionReason: string }
    }

/** The reason line of a request about these pushes, one clause each. */
export const pushReason = (pushes: readonly OutsidePush[]): string => [...new Set(pushes.map(outsideText))].join('; ')

/** The command a merge runs and the writes it names, as the hook read them. */
interface Beyond {
  command: string
  writes: readonly NamedWrite[]
}

const refusal = (message: string): PushOutput => ({
  hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: message },
})

/**
 * Asks at the shell about a merge the GitHub write hold cannot show in full, which the built-in
 * rule would otherwise run unasked; the user's yes covers the merge at the hold too.
 */
async function askBeyondHold(
  task: Task,
  call: { tool: string; id?: string | undefined; input: Record<string, unknown>; cwd: string } & Beyond,
  why: string,
  signal: AbortSignal,
): Promise<PushOutput> {
  const reason = `Merges ask here when ${why}, which the GitHub write hold cannot show`
  const asked = { tool: call.tool, callId: call.id, input: call.input, shell: { command: call.command, cwd: call.cwd } }
  const answer = await askAboutHeldCall(task.id, { ...asked, reason }, [signal])
  if (answer.behavior === 'deny') {
    return refusal(answer.message)
  }
  if (call.id !== undefined) {
    grantCall(task.id, call.id, { writes: call.writes, ruled: 'answer' })
  }
  noteAllowedCall(task.id, call.id, call.input)
  return {}
}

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
  const own = async () => userRuleAllows(task, call.tool, call.input, call.id ?? '')
  if (call.id !== undefined && writes.length > 0) {
    grantCall(task.id, call.id, { writes, ruled: (await own()) ? 'rule' : null })
  }
  const beyond = mergeBeyondHold(command)
  if (beyond !== null && (await mergeSkipped(task)) && !(await own())) {
    return askBeyondHold(task, { ...call, command, writes }, beyond, signal)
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
  return refusal(answer.message)
}
