import { oneLine, type Task } from '@seti/shared'
import { trackQuestionRepeated } from './analytics/requests.js'
import { awayNow, awayText } from './away-answers.js'
import { ASK_ID_PREFIX, isAsyncAsk } from './question-calls.js'
import { alreadyAskedResult, askedResult, partlyAskedNote } from './question-guidance.js'
import { subagentOfCall } from './question-subagent.js'
import { askedQuestions, auditAsked, groupFor, newRows, type AskedQuestion } from './questions.js'
import { ToolRefusal } from './seti-tools/tool.js'
import { questions } from './store/questions.js'
import { refreshBlocked } from './task-blocked.js'

const BAD_INPUT = 'ask_question needs one to four questions, each with a question and two to four labelled options.'

/** Open ask_question groups one agent may have at once. */
const OPEN_ASKS_MAX = 4

const TOO_MANY =
  `You already have ${String(OPEN_ASKS_MAX)} asks waiting for the user in Seti, so Seti recorded nothing. ` +
  'Wait for their answers, which reach you as a message from Seti, or end your turn if nothing else is left.'

/** The away words beside the result while Away is on, so the agent keeps to reversible work. */
async function awayNote(): Promise<string | null> {
  const on = await awayNow()
  return on === null ? null : awayText(on.message, 0, on.mode)
}

/** One question as a repeat is told apart: its header, its question and its labels in order. */
const keyOf = (question: Pick<AskedQuestion, 'header' | 'prompt' | 'options'>) =>
  JSON.stringify([
    oneLine(question.header),
    oneLine(question.prompt),
    ...question.options.map((option) => oneLine(option.label)),
  ])

/** Records the questions the agent has not asked yet; the result names the asks that wait. */
async function record(task: Task, asked: readonly AskedQuestion[], groupId: string, callId: string | undefined) {
  const open = (await questions.openList(task.id)).filter(isAsyncAsk)
  const byKey = new Map(open.map((question) => [keyOf(question), question]))
  const repeats = asked.flatMap((question) => byKey.get(keyOf(question)) ?? [])
  const fresh = asked.filter((question) => !byKey.has(keyOf(question)))
  if (fresh.length === 0) {
    trackQuestionRepeated(repeats[0]?.kind ?? 'choice')
    return { text: alreadyAskedResult(repeats), stored: false }
  }
  if (new Set(open.map((question) => question.group_id)).size >= OPEN_ASKS_MAX) {
    throw new ToolRefusal(TOO_MANY)
  }
  const subagent = callId === undefined ? null : await subagentOfCall(task.id, callId)
  const options = {
    toolUseID: `${ASK_ID_PREFIX}${callId ?? groupId}`,
    ...(subagent === null ? {} : { agentID: subagent }),
  }
  const stored = await questions.open(newRows(task.id, groupId, fresh, options))
  await auditAsked(task.id, stored)
  const away = await awayNote()
  const note = repeats.length === 0 ? [] : [partlyAskedNote(repeats)]
  return { text: [askedResult(groupId, away), ...note].join(' '), stored: true }
}

/**
 * Records an agent's ask_question call as a question group and returns at once: the user answers
 * in Seti whenever they get to it, and the answers reach the agent as Seti's update. A question
 * the agent already has open, with the same header, question and labels, is left out, a call with
 * nothing new records nothing, and an agent may have only OPEN_ASKS_MAX asks open. A node's ask
 * names the group, so the same call sent again after a restart records nothing either. Away
 * leaves the questions open for the user. The runtime's call id, when it names one, finds the
 * subagent that asked in the transcript.
 */
export async function askAsync(task: Task, input: Record<string, unknown>, callId?: string): Promise<string> {
  const asked = askedQuestions(input)
  if (asked === null) {
    throw new ToolRefusal(BAD_INPUT)
  }
  const { again, groupId } = await groupFor()
  if (again) {
    await refreshBlocked(task.id)
    return askedResult(groupId, await awayNote())
  }
  const { text, stored } = await record(task, asked, groupId, callId)
  if (stored) {
    await refreshBlocked(task.id)
  }
  return text
}
