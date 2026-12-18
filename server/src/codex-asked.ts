import type { NodeAnswer, Task, ToolCall } from '@seti/shared'
import { QUESTION_TOOL } from './question-tool.js'
import { askQuestions } from './questions.js'

type Verdict = NodeAnswer<'call.decide'>

/** The user's answers to a Codex agent's questions, by question text, as Codex is answered. */
async function askedUser(task: Task, call: ToolCall, signal: AbortSignal): Promise<Verdict> {
  const questions = (call.question?.questions ?? []).map((one) => ({
    question: one.text,
    header: one.header ?? one.text,
    options: one.options.map((label) => ({ label })),
    multiSelect: one.multiple === true,
  }))
  const options = { signal, toolUseID: call.callId, requestId: call.callId, suggestions: [] }
  const result = await askQuestions(task.id, { questions }, options, signal)
  if (result.behavior !== 'allow') {
    return { allow: false, message: result.message }
  }
  const given = result.updatedInput?.answers
  const entries = typeof given === 'object' && given !== null ? Object.entries(given) : []
  const answers = entries.map(([text, answer]) => [text, Array.isArray(answer) ? answer.join(', ') : String(answer)])
  return { allow: true, input: { answers: Object.fromEntries(answers) } }
}

/**
 * Where a call Seti decides comes from: a runtime's own request about it (`runtime`), a call of
 * Seti's own tools reaching the control plane (`seti`), or one of a server Seti runs on the host
 * (`host`). Seti runs the last two itself, so the user may edit the arguments they run with.
 */
export type Origin = 'runtime' | 'seti' | 'host'

/**
 * The answer to a call that asks the user by itself, or null for any other: a runtime's own
 * question waits for the user, and Seti's ask_question runs at once, since it asks them itself.
 */
export async function askedDirectly(task: Task, call: ToolCall, signal: AbortSignal, origin: Origin) {
  if (call.kind === 'question') {
    return askedUser(task, call, signal)
  }
  const seti = origin !== 'host' && call.mcp?.server === 'seti'
  return seti && call.mcp?.tool === QUESTION_TOOL ? ({ allow: true } satisfies Verdict) : null
}
