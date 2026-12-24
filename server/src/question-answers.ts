import type { PermissionResult } from '@anthropic-ai/claude-agent-sdk'
import {
  answerText,
  type AnswerQuestionsInput,
  type AnswerQuestionsResult,
  type Question,
  type QuestionAnswerer,
  type QuestionAnswerItem,
} from '@seti/shared'
import { trackQuestionSettled } from './analytics/requests.js'
import { audit } from './audit.js'
import { fromEa, refuseAgent } from './ea-guard.js'
import { HttpError } from './http.js'
import { handAnswers, releaseHeld } from './inputs.js'
import { isAsyncAsk } from './question-calls.js'
import { askerState, noteIfAnswered, settleAll, type SettleItem } from './question-delivery.js'
import { expireGroup, resumeGroup, waiterOf } from './questions.js'
import { deliverLateAnswers, isLateGroup } from './restart-waits.js'
import { credentialFindings } from './scrub.js'
import { dismissSecret } from './secret-questions.js'
import { questions } from './store/questions.js'
import { refreshBlocked } from './task-blocked.js'
import { noteUserPart } from './turn-origin.js'

/** The refusal of an answer that holds a secret, which goes through a secret question instead. */
export const SECRET_ANSWER =
  'That answer looks like a secret or credential, which answers never carry. Dismiss the question and ' +
  'tell the agent to ask with ask_secret, which keeps the value out of its transcript.'

const DISMISSED_ONE = 'The user dismissed this question without answering. Decide yourself and say what you assumed.'

const DISMISSED_TEXT =
  'The user dismissed your questions without answering. Go on with your best judgment and say what you ' +
  'assumed, or end your turn if you cannot go on without an answer.'

const DISMISSED_ALL: PermissionResult = { behavior: 'deny', message: DISMISSED_TEXT }

const named = (question: Question) => `"${question.header}"`

/** Why the answer does not fit the question, or null when it does. */
function answerProblem(question: Question, item: Extract<QuestionAnswerItem, { action: 'answer' }>): string | null {
  const labels = new Set(question.options.map((option) => option.label))
  const unknown = item.selected.find((label) => !labels.has(label))
  if (unknown !== undefined) {
    return `${named(question)} has no option "${unknown}"`
  }
  const picks = new Set(item.selected).size + (item.other === null ? 0 : 1)
  if (picks === 0) {
    return `${named(question)} has no answer; pick an option or write one`
  }
  if (!question.multi && picks > 1) {
    return `${named(question)} takes one answer`
  }
  return null
}

const SECRET_FIELD = 'enter it in its own field on the Requests page; answers never carry a secret'

function checkItem(question: Question, item: QuestionAnswerItem): void {
  if (item.action === 'dismiss') {
    return
  }
  if (question.kind === 'secret') {
    throw new HttpError(400, `${named(question)} asks for a secret: ${SECRET_FIELD}`)
  }
  const problem = answerProblem(question, item)
  if (problem !== null) {
    throw new HttpError(400, problem)
  }
  if (item.other !== null && credentialFindings(item.other).length > 0) {
    throw new HttpError(422, SECRET_ANSWER)
  }
}

async function auditSettled(question: Question, by: QuestionAnswerer): Promise<void> {
  const answered = question.status === 'answered' && question.answer !== null
  const asker = isAsyncAsk(question) ? await askerState(question) : undefined
  trackQuestionSettled(question, answered ? 'answered' : 'dismissed', asker)
  const relayed = by === 'ea' ? ' through the EA' : ''
  await audit.record({
    actor: 'user',
    kind: answered ? 'task.question_answered' : 'task.question_dismissed',
    subject_type: 'task',
    subject_id: question.task_id,
    summary: `${answered ? 'Answered' : 'Dismissed'} question "${question.header}" of task "${question.task_title}"${relayed}`,
    detail: {
      title: question.task_title,
      question_id: question.id,
      group_id: question.group_id,
      by,
      kind: question.multi ? 'choice_multi' : question.kind,
      selected: question.answer?.selected ?? [],
      own_words_chars: question.answer?.other?.length ?? 0,
    },
  })
}

/** What Claude Code reads for one settled question: picked labels and own words, or why none. */
function answerValue(question: Question): string[] {
  if (question.answer === null) {
    return [DISMISSED_ONE]
  }
  const { selected, other } = question.answer
  const words = other === null ? [] : [other]
  return question.multi ? [...selected, ...words] : [other ?? answerText(question.answer)]
}

/**
 * The tool result of a settled group: AskUserQuestion's own input with `answers` keyed by each
 * question's text, as Claude Code reads it; a group the user only dismissed is turned down.
 */
function groupResult(group: readonly Question[], input: Record<string, unknown>): PermissionResult {
  if (group.every((question) => question.status === 'dismissed')) {
    return DISMISSED_ALL
  }
  const asked = Array.isArray(input.questions) ? (input.questions as unknown[]) : []
  const answers: Record<string, string | string[]> = {}
  for (const question of group) {
    const original = asked[question.position]
    const text =
      typeof original === 'object' && original !== null && 'question' in original ? original.question : undefined
    const value = answerValue(question)
    answers[typeof text === 'string' ? text : question.prompt] =
      question.multi && question.answer !== null ? value : value.join(', ')
  }
  return { behavior: 'allow', updatedInput: { ...input, answers } }
}

const LATE_ANSWERS = "Seti restarted while you waited for the user's answers, so your question call ended without them."

/** What the agent reads when the answers come after a restart ended the call that asked. */
function lateAnswersText(group: readonly Question[]): string {
  if (group.every((question) => question.status === 'dismissed')) {
    return `${LATE_ANSWERS} ${DISMISSED_TEXT}`
  }
  const answers = group.map((question) => `- ${question.prompt}\n  Answer: ${answerValue(question).join(', ')}`)
  return [
    `${LATE_ANSWERS} The user has answered since:`,
    answers.join('\n'),
    'Continue where you left off with these answers; do not ask the same questions again.',
  ].join('\n\n')
}

/** Turns down the call of a dismissed secret question; true when an agent still waited on it. */
async function deliverSecret(question: Question): Promise<boolean> {
  if (dismissSecret(question.id)) {
    return true
  }
  await expireGroup(question.group_id, 'no session waits on it')
  return false
}

/** Hands a group back to its agent once every question in it is settled; true when it did. */
async function deliverGroup(groupId: string): Promise<boolean> {
  const group = await questions.group(groupId)
  if (group.length === 0 || group.some((question) => question.status === 'open')) {
    return false
  }
  if (group.some((question) => question.status === 'expired')) {
    return false
  }
  const [first] = group
  if (first?.kind === 'secret') {
    return deliverSecret(first)
  }
  if (first !== undefined && isAsyncAsk(first)) {
    return noteIfAnswered(groupId)
  }
  const waiter = waiterOf(groupId)
  if (waiter === undefined && isLateGroup(groupId)) {
    return deliverLateAnswers(groupId, lateAnswersText(group))
  }
  if (waiter === undefined) {
    await expireGroup(groupId, 'no session waits on it')
    return false
  }
  return resumeGroup(groupId, groupResult(group, waiter.input))
}

/**
 * Hands each settled group back once all of it is settled: to its waiting call, or for an
 * ask_question as Seti's update. Returns the agents whose call went on and those with answers.
 */
async function handBack(settled: readonly Question[], answered: ReadonlySet<string>) {
  const resumed = new Set<string>()
  const asks = new Set(answered)
  for (const [groupId, question] of new Map(settled.map((q) => [q.group_id, q]))) {
    if (!(await deliverGroup(groupId))) {
      continue
    }
    if (isAsyncAsk(question)) {
      asks.add(question.task_id)
    } else {
      resumed.add(question.task_id)
    }
  }
  return { resumed, asks }
}

/**
 * Answers and dismisses questions in one go, checking every answer before it stores any.
 * Questions that are no longer open are left out. An ask_question group's answers go to its
 * agent as Seti's update once all of it is settled; a runtime's own question goes back to the
 * call that waits. The EA's answers are recorded as relayed; agents and mods never answer for
 * the user.
 */
export async function answerQuestions(input: AnswerQuestionsInput): Promise<AnswerQuestionsResult> {
  refuseAgent("answer the user's questions")
  const by: QuestionAnswerer = fromEa() ? 'ea' : 'user'
  const byId = new Map((await questions.byIds(input.items.map((item) => item.id))).map((q) => [q.id, q]))
  if (by === 'ea' && [...byId.values()].some((question) => question.server !== null)) {
    throw new HttpError(403, "Only the user answers an MCP server's question, in Seti")
  }
  const open = input.items.flatMap((item): SettleItem[] => {
    const question = byId.get(item.id)
    return question?.status === 'open' ? [{ question, item }] : []
  })
  for (const { question, item } of open) {
    checkItem(question, item)
  }
  const { settled, answered } = await settleAll(open, by)
  const result: AnswerQuestionsResult = {
    answered: settled.filter((question) => question.status === 'answered').length,
    dismissed: settled.filter((question) => question.status === 'dismissed').length,
    skipped: input.items.length - settled.length,
    resumed: [],
  }
  for (const question of settled) {
    noteUserPart(question.task_id)
    await auditSettled(question, by)
  }
  const { resumed, asks } = await handBack(settled, answered)
  for (const question of new Map(settled.map((q) => [q.task_id, q])).values()) {
    const taskId = question.task_id
    const delivered = asks.has(taskId) && (await handAnswers(taskId, 'user'))
    await refreshBlocked(taskId)
    if (resumed.has(taskId)) {
      await releaseHeld(taskId)
    }
    if (delivered || resumed.has(taskId)) {
      result.resumed.push({ task_id: taskId, task_title: question.task_title })
    }
  }
  return result
}

const callBound = (question: Question) => question.kind === 'secret' || question.server !== null

/**
 * Shelves the questions that wait as Away turns on and cannot outlive their call: a secret's and
 * an MCP server's question are dismissed, the secret's call with the away words, so the agent
 * asks again once the user is back. An agent's own questions stay open for the user. Returns the
 * questions it settled.
 */
export async function shelveForAway(open: readonly Question[], text: string): Promise<Question[]> {
  const settled: Question[] = []
  for (const question of open.filter(callBound)) {
    const done = await questions.dismiss(question.id, 'away')
    if (done !== undefined) {
      settled.push(done)
    }
  }
  for (const groupId of new Set(settled.map((question) => question.group_id))) {
    const [first] = settled.filter((question) => question.group_id === groupId)
    if (first === undefined) {
      continue
    }
    const resumed = first.kind === 'secret' ? dismissSecret(first.id, text) : await deliverGroup(groupId)
    if (first.kind === 'secret' && !resumed) {
      await expireGroup(groupId, 'no session waits on it')
    }
    await refreshBlocked(first.task_id)
    if (resumed) {
      await releaseHeld(first.task_id)
    }
  }
  return settled
}
