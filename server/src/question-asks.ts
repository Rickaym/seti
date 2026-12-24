import type { Task } from '@seti/shared'
import { trackQuestionRepeated } from './analytics/requests.js'
import { awayNow, awayText } from './away-answers.js'
import { ASK_ID_PREFIX, isAsyncAsk } from './question-calls.js'
import { alreadyAskedResult, askedResult } from './question-guidance.js'
import { askedQuestions, auditAsked, groupFor, newRows } from './questions.js'
import { ToolRefusal } from './seti-tools/tool.js'
import { questions } from './store/questions.js'
import { refreshBlocked } from './task-blocked.js'

const BAD_INPUT = 'ask_question needs one to four questions, each with a question and two to four labelled options.'

/** The away words beside the result while Away is on, so the agent keeps to reversible work. */
async function awayNote(): Promise<string | null> {
  const on = await awayNow()
  return on === null ? null : awayText(on.message, 0, on.mode)
}

/**
 * Records an agent's ask_question call as a question group and returns at once: the user answers
 * in Seti whenever they get to it, and the answers reach the agent as Seti's update. A question
 * the agent already has open is left out, and a call with nothing new records nothing. A node's
 * ask names the group, so the same call sent again after a restart records nothing either. Away
 * leaves the questions open for the user.
 */
export async function askAsync(task: Task, input: Record<string, unknown>, callId: string): Promise<string> {
  const asked = askedQuestions(input)
  if (asked === null) {
    throw new ToolRefusal(BAD_INPUT)
  }
  const { again, groupId } = await groupFor()
  if (again) {
    await refreshBlocked(task.id)
    return askedResult(groupId, await awayNote())
  }
  const open = (await questions.openList(task.id)).filter(isAsyncAsk)
  const known = new Set(open.map((question) => question.prompt))
  const fresh = asked.filter((question) => !known.has(question.prompt))
  if (fresh.length === 0) {
    trackQuestionRepeated(open.find((question) => question.prompt === asked[0]?.prompt)?.kind ?? 'choice')
    return alreadyAskedResult(asked.map((question) => question.header))
  }
  const stored = await questions.open(newRows(task.id, groupId, fresh, { toolUseID: `${ASK_ID_PREFIX}${callId}` }))
  await auditAsked(task.id, stored)
  await refreshBlocked(task.id)
  const repeated = asked.length - fresh.length
  const note = repeated === 0 ? null : `${String(repeated)} of them you had asked already; those still wait too.`
  return [askedResult(groupId, await awayNote()), ...(note === null ? [] : [note])].join(' ')
}
