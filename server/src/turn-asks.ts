import type { CanUseTool } from '@anthropic-ai/claude-agent-sdk'
import type { NodeAnswer, NodeAsk, Task, ToolCall } from '@seti/shared'
import { audit } from './audit.js'
import { noteAllowedCall } from './call-allowed.js'
import { chatgptHostsFor } from './codex-chatgpt.js'
import { decideRuledCall } from './codex-decide.js'
import { effectiveCompact } from './compact.js'
import { tasks } from './db.js'
import { grantCall, type Ruled } from './egress-grants.js'
import { decideEgressWrite } from './egress-write-check.js'
import { elicitVerdict } from './elicitation.js'
import { noteMailTicket } from './gmail/tickets.js'
import { namedWrites } from './outward-push.js'
import { askAboutRepeat, canUseToolFor } from './permission-requests.js'
import { pushCall } from './push-asks.js'
import { compactWithQuestions } from './question-reminders.js'
import { repeatReason } from './repeat-guard.js'
import { reviewAsked, reviewCall } from './review-hooks.js'
import { dropRuleAllowed } from './rule-notes.js'
import { redactSecrets } from './scrub.js'
import { callSessionTool, listSessionTools, noteSessionApproval } from './session-tools.js'
import { archiveSettings } from './store/archive.js'
import { allowedFor } from './store/change-requests.js'

type AskOptions = Parameters<CanUseTool>[2]

/**
 * Marks a shell call the user's answer or rules allowed in the agent's proxy grants, until it
 * ends: the writes the push hook read stay, since the runtime may give no folder here.
 */
async function grantShellWrites(
  taskId: string,
  call: { id: string; command: string | undefined; cwd: unknown },
  ruled: Ruled,
) {
  if (call.command !== undefined && call.id !== '') {
    const task = await taskOf(taskId)
    const cwd = typeof call.cwd === 'string' ? call.cwd : null
    grantCall(taskId, call.id, { writes: cwd === null ? [] : await namedWrites(task, call.command, cwd), ruled })
  }
}

async function taskOf(taskId: string): Promise<Task> {
  const task = await tasks.get(taskId)
  if (!task) {
    throw new Error('This agent no longer exists in Seti.')
  }
  return task
}

/** Records that the agent repeats a call, then asks the user whether it may go on. */
async function repeatCall(taskId: string, { tool, input, results }: NodeAsk<'repeat.ask'>, signal: AbortSignal) {
  if (!(await archiveSettings.get()).repeat_guard) {
    return { outcome: 'off' } as const
  }
  const task = await taskOf(taskId)
  const reason = repeatReason(tool, results)
  await audit.record({
    actor: 'system',
    kind: 'task.repeat_stopped',
    subject_type: 'task',
    subject_id: task.id,
    summary: `Stopped task "${task.title}" to ask the user: ${reason}`,
    detail: { title: task.title, tool, results },
  })
  const answer = await askAboutRepeat(taskId, { tool, input }, reason, [signal])
  if (answer.behavior === 'deny') {
    return { outcome: 'denied', message: answer.message } as const
  }
  return { outcome: 'allowed', always: answer.decisionClassification === 'user_permanent' } as const
}

const COMMAND_CHARS = 500

/** The guard's refusals go to the audit log, so the user sees what an agent tried. */
export async function auditRefusal(taskId: string, command: string, reason: string): Promise<void> {
  const task = await taskOf(taskId)
  const shown = redactSecrets(command).slice(0, COMMAND_CHARS)
  await audit.record({
    actor: 'system',
    kind: 'task.permission_denied',
    subject_type: 'task',
    subject_id: task.id,
    summary: `Refused a command of task "${task.title}": ${reason}`,
    detail: { title: task.title, tool: 'Bash', command: shown, guard: true },
  })
}

/** The arguments a review hook's output lets the call run with, or null when it holds the call. */
function reviewAllows(output: unknown): Record<string, unknown> | null {
  const specific = (output as { hookSpecificOutput?: { permissionDecision?: unknown; updatedInput?: unknown } })
    .hookSpecificOutput
  const input = specific?.updatedInput
  return specific?.permissionDecision === 'allow' && typeof input === 'object' && input !== null
    ? (input as Record<string, unknown>)
    : null
}

/** Asks the user to review an MCP call, noting the call they allow, as it then runs. */
async function reviewAsk(taskId: string, call: NodeAsk<'review.ask'>, signal: AbortSignal) {
  const output = await reviewCall(await taskOf(taskId), call, signal)
  const allowed = reviewAllows(output)
  if (allowed !== null) {
    noteSessionApproval(taskId, call.tool, allowed)
    noteAllowedCall(taskId, call.id, allowed)
    noteMailTicket(taskId, call.tool, allowed)
  }
  return { output }
}

/** What the control plane answers a node while one of the agent's turns waits on it. */
export const turnAnswers = {
  'permission.ask': async (
    taskId: string,
    { tool, input, options, cwd, plans }: NodeAsk<'permission.ask'>,
    signal: AbortSignal,
  ): Promise<NodeAnswer<'permission.ask'>> => {
    // The node handed on the runtime's own options, without their signal.
    const asked = { ...(options as Omit<AskOptions, 'signal'>), signal }
    // The runtime asks, so no rule of its own ran the call and none answers its server's question.
    dropRuleAllowed(taskId, asked.toolUseID)
    const review = await reviewAsked(await taskOf(taskId), { tool, id: asked.toolUseID, input }, signal)
    const answer = review ?? (await canUseToolFor(taskId, signal)(tool, input, asked, { cwd, plans }))
    const { result, note } = answer
    if (result.behavior === 'allow') {
      noteSessionApproval(taskId, tool, result.updatedInput ?? input)
      noteMailTicket(taskId, tool, result.updatedInput ?? input)
      const command = tool === 'Bash' && typeof input.command === 'string' ? input.command : undefined
      // An audited call keeps the grant its rule gave it before it ran, never the user's answer.
      const ruled = 'audited' in answer ? null : 'answer'
      await grantShellWrites(taskId, { id: asked.toolUseID, command, cwd }, ruled)
    }
    return note === undefined ? { result } : { result, context: note }
  },
  'review.ask': reviewAsk,
  'push.ask': async (taskId: string, call: NodeAsk<'push.ask'>, signal: AbortSignal) => ({
    output: await pushCall(await taskOf(taskId), call, signal),
  }),
  'repeat.ask': async (taskId: string, ask: NodeAsk<'repeat.ask'>, signal: AbortSignal) =>
    repeatCall(taskId, ask, signal),
  'hook.compact': async (taskId: string) => ({
    instructions: await compactWithQuestions(taskId, (await effectiveCompact(taskId)).instructions),
  }),
  'sandbox.hosts': async (taskId: string) => ({
    hosts: [...(await allowedFor(taskId)), ...chatgptHostsFor(await taskOf(taskId))],
  }),
  'tools.list': async (taskId: string) => listSessionTools(await taskOf(taskId)),
  'tool.call': async (taskId: string, call: NodeAsk<'tool.call'>, signal: AbortSignal) =>
    callSessionTool(taskId, call, signal),
  // The node handed on the neutral call its runtime's adapter made.
  'call.decide': async (taskId: string, { call }: NodeAsk<'call.decide'>, signal: AbortSignal) => {
    const asked = call as ToolCall
    if (asked.elicit !== undefined) {
      return elicitVerdict(taskId, asked.elicit, signal)
    }
    const { verdict, ruled } = await decideRuledCall(taskId, asked, signal)
    if (verdict.allow && asked.kind === 'mcp') {
      noteSessionApproval(taskId, asked.name, verdict.input ?? asked.input)
      noteMailTicket(taskId, asked.name, verdict.input ?? asked.input)
    }
    if (verdict.allow) {
      const command = asked.shell?.action === 'run' ? asked.shell.command : undefined
      const cwd = (asked.input as { cwd?: unknown } | null)?.cwd
      await grantShellWrites(
        taskId,
        { id: asked.callId, command, cwd: typeof cwd === 'string' ? cwd : (await taskOf(taskId)).cwd },
        ruled,
      )
    }
    return verdict
  },
  'egress.write': async (taskId: string, write: NodeAsk<'egress.write'>) => decideEgressWrite(taskId, write),
}
