import { randomUUID } from 'node:crypto'
import { mcpElicitation, type ElicitAnswer, type McpElicitationAsk, type NodeAnswer } from '@seti/shared'
import { audit } from './audit.js'
import { answerIfAway, askKey } from './away-answers.js'
import { takeRuleAllowed, takeUserAllowed } from './call-allowed.js'
import { elicitForm, questionsOf, contentOf, type ElicitForm } from './elicitation-form.js'
import { askServerQuestions } from './questions.js'
import { recordAck } from './request-acks.js'
import { timeoutSettings } from './store/permissions.js'

/** The name a runtime gives a server inside its tool names, as Claude Code does. */
const toolPrefix = (server: string) => `mcp__${server.replace(/[^\w-]/g, '_')}__`

/** The one call of this server still running when it asked, or null when there is none or several. */
function callOf(ask: McpElicitationAsk): { id: string; tool: string } | null {
  const running = ask.calls.filter((call) => call.tool.startsWith(toolPrefix(ask.server)))
  const [only] = running
  return running.length === 1 && only !== undefined ? only : null
}

const NOTES = {
  declined: (server: string) => `The ${server} MCP server asked the user to confirm, and the user declined.`,
  declinedFields: (server: string) => `The ${server} MCP server asked the user for input, and the user declined.`,
  unanswered: (server: string) => `The ${server} MCP server asked the user a question that was not answered in time.`,
  secret: (server: string) =>
    `The ${server} MCP server asked for a secret, which Seti does not collect this way; ` +
    'ask the user to add it as a connection in Seti.',
  unreadable: (server: string) =>
    `The ${server} MCP server asked a question in a form Seti cannot show the user, so Seti declined it.`,
}

async function refused(taskId: string, ask: McpElicitationAsk, reason: 'secret' | 'unreadable'): Promise<ElicitAnswer> {
  await audit.record({
    actor: 'system',
    kind: 'mcp.question_refused',
    subject_type: 'task',
    subject_id: taskId,
    summary: `Declined a question of the ${ask.server} MCP server: ${reason === 'secret' ? 'it asked for a secret' : 'Seti cannot show its form'}`,
    detail: { server: ask.server, reason },
  })
  return { action: 'decline', note: NOTES[reason](ask.server) }
}

/** Why Seti said yes for the user: their Allow in a request, or an Allow rule they keep in Seti. */
type Basis = { basis: 'user_allow' } | { basis: 'user_rule'; rule: string }

const BECAUSE: Record<Basis['basis'], string> = {
  user_allow: 'as the user allowed this call',
  user_rule: "as the user's Allow rule allows this tool",
}

/** Accepts a plain confirmation of a call the user allowed in Seti, which was their yes to it. */
async function confirmedByAllow(
  taskId: string,
  { ask, form, call }: { ask: McpElicitationAsk; form: ElicitForm; call: { id: string; tool: string } },
  basis: Basis,
): Promise<ElicitAnswer> {
  await audit.record({
    actor: 'system',
    kind: 'mcp.confirmation_answered',
    subject_type: 'task',
    subject_id: taskId,
    summary: `Confirmed ${call.tool} to the ${ask.server} MCP server, ${BECAUSE[basis.basis]}`,
    detail: { server: ask.server, tool: call.tool, call_id: call.id, ...basis },
  })
  return { action: 'accept', content: form.kind === 'confirm' && form.field !== null ? { [form.field]: form.yes } : {} }
}

/** The user's yes to the one running call, from their Allow in a request or their own rule. */
function basisOf(taskId: string, callId: string): Basis | null {
  if (takeUserAllowed(taskId, callId)) {
    return { basis: 'user_allow' }
  }
  const rule = takeRuleAllowed(taskId, callId)
  return rule === null ? null : { basis: 'user_rule', rule }
}

/** Puts the server's question to the user, waiting at most the request timeout. */
async function askUser(
  taskId: string,
  { ask, form, callId }: { ask: McpElicitationAsk; form: ElicitForm; callId: string },
  signal: AbortSignal,
): Promise<ElicitAnswer> {
  const questions = questionsOf(ask, form)
  await audit.record({
    actor: 'system',
    kind: 'mcp.question_asked',
    subject_type: 'task',
    subject_id: taskId,
    summary: `The ${ask.server} MCP server asked the user a question during a call`,
    detail: { server: ask.server, call_id: callId, form: form.kind, questions: questions.length },
  })
  const what = `A question of the ${ask.server} MCP server`
  const key = askKey(
    'mcp_question',
    ask.server,
    questions.map((question) => question.prompt),
  )
  const shelved = await answerIfAway(taskId, { outcome: 'shelved', key, what })
  if (shelved !== null) {
    return { action: 'decline', note: shelved }
  }
  const limit = new AbortController()
  const minutes = (await timeoutSettings.get()).request_timeout_minutes
  const timer =
    minutes > 0
      ? setTimeout(() => {
          limit.abort()
        }, minutes * 60_000)
      : undefined
  const group = await askServerQuestions(taskId, { server: ask.server, callId }, questions, [signal, limit.signal])
  clearTimeout(timer)
  if (group === null) {
    if (limit.signal.aborted && !signal.aborted) {
      await recordAck({ task_id: taskId, reason: 'timed_out', outcome: 'expired', ask_key: key, what })
    }
    return { action: 'cancel', note: NOTES.unanswered(ask.server) }
  }
  const content = contentOf(form, group)
  if (content === null) {
    const note = form.kind === 'fields' ? NOTES.declinedFields : NOTES.declined
    return { action: 'decline', note: note(ask.server) }
  }
  return { action: 'accept', content }
}

/**
 * Seti's answer to a question an MCP server asks during one of the agent's calls. A plain
 * confirmation of the one running call of that server is accepted once when the user allowed
 * that call in a request, or when an Allow rule they keep in Seti (global or the agent's own)
 * let it run unasked, as Seti noted when the call was decided; never on a built-in or inherited
 * rule, a mode or Away alone. A secret or a form Seti cannot show is declined; anything else goes
 * to the user, and nothing that asks for input is ever accepted without them.
 */
export async function answerElicitation(taskId: string, raw: unknown, signal: AbortSignal): Promise<ElicitAnswer> {
  const ask = mcpElicitation.parse(raw)
  const form = elicitForm(ask)
  if (form.kind === 'secret' || form.kind === 'unreadable') {
    return refused(taskId, ask, form.kind)
  }
  const call = callOf(ask)
  const basis = form.kind === 'confirm' && call !== null ? basisOf(taskId, call.id) : null
  if (call !== null && basis !== null) {
    return confirmedByAllow(taskId, { ask, form, call }, basis)
  }
  return askUser(taskId, { ask, form, callId: call?.id ?? `elicit-${randomUUID()}` }, signal)
}

/**
 * The answer as the verdict a runtime's ask takes: allowed with the content for the server, or
 * refused with the sentence for the agent.
 */
export async function elicitVerdict(
  taskId: string,
  raw: unknown,
  signal: AbortSignal,
): Promise<NodeAnswer<'call.decide'>> {
  const answer = await answerElicitation(taskId, raw, signal)
  return answer.action === 'accept'
    ? { allow: true, input: answer.content ?? {} }
    : { allow: false, message: answer.note ?? '' }
}
