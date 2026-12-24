import { randomUUID } from 'node:crypto'
import type { CanUseTool, PermissionResult } from '@anthropic-ai/claude-agent-sdk'
import {
  clip,
  isRecord,
  isYesNo,
  type Question,
  QUESTION_DESCRIPTION_MAX,
  QUESTION_HEADER_MAX,
  QUESTION_LABEL_MAX,
  QUESTION_OPTIONS_MAX,
  QUESTION_PROMPT_MAX,
  type QuestionOption,
} from '@seti/shared'
import { trackQuestionSettled, trackQuestionsAsked } from './analytics/requests.js'
import { audit } from './audit.js'
import { answerIfAway, askKey } from './away-answers.js'
import { tasks } from './db.js'
import { askBeingAnswered } from './node-link.js'
import { questionCalls } from './question-calls.js'
import { stoppingForRestart } from './restart-state.js'
import { redactSecrets } from './scrub.js'
import { questions, type NewQuestion } from './store/questions.js'
import { refreshBlocked } from './task-blocked.js'

/**
 * Claude Code's own tool for asking the user. Seti turns it off in its sessions for ask_question,
 * and still holds a call of it until answered.
 */
export const ASK_TOOL = 'AskUserQuestion'

const QUESTIONS_MAX = 4

const textOf = (value: unknown) => (typeof value === 'string' ? value.trim() : '')

/** One question of the tool's input, as far as Seti shows it. */
interface AskedQuestion {
  header: string
  prompt: string
  multi: boolean
  options: QuestionOption[]
}

function optionOf(value: unknown): QuestionOption | null {
  const label = isRecord(value) ? textOf(value.label) : ''
  if (label === '' || !isRecord(value)) {
    return null
  }
  const description = textOf(value.description)
  return {
    label: clip(label, QUESTION_LABEL_MAX),
    description: description === '' ? null : clip(redactSecrets(description), QUESTION_DESCRIPTION_MAX),
  }
}

function questionOf(value: unknown): AskedQuestion | null {
  if (!isRecord(value) || !Array.isArray(value.options)) {
    return null
  }
  const prompt = textOf(value.question)
  const options = value.options.map(optionOf)
  if (prompt === '' || options.length === 0 || options.length > QUESTION_OPTIONS_MAX || options.includes(null)) {
    return null
  }
  const header = textOf(value.header)
  return {
    header: clip(redactSecrets(header === '' ? prompt : header), QUESTION_HEADER_MAX),
    prompt: clip(redactSecrets(prompt), QUESTION_PROMPT_MAX),
    multi: value.multiSelect === true,
    options: options.filter((option) => option !== null),
  }
}

/** The questions of an AskUserQuestion call, or null when its input does not hold any. */
function askedQuestions(input: Record<string, unknown>): AskedQuestion[] | null {
  const list = input.questions
  if (!Array.isArray(list) || list.length === 0 || list.length > QUESTIONS_MAX) {
    return null
  }
  const asked = list.map(questionOf)
  return asked.includes(null) ? null : asked.filter((question) => question !== null)
}

const BAD_INPUT: PermissionResult = {
  behavior: 'deny',
  message: 'AskUserQuestion needs one to four questions, each with a question and two to four labelled options.',
}

const EXPIRED: PermissionResult = { behavior: 'deny', message: 'The questions were dropped.', interrupt: true }

/** A call waiting for its answers: the input to hand back and how to resume the agent. */
interface Waiter {
  taskId: string
  input: Record<string, unknown>
  resolve: (result: PermissionResult) => void
}

const calls = new Map<string, Waiter>()

/** Calls waiting for the user, by question group, as the blocked rule reads them too. */
const waiting = {
  get: (groupId: string): Waiter | undefined => calls.get(groupId),
  has: (groupId: string): boolean => calls.has(groupId),
  set: (groupId: string, waiter: Waiter): void => {
    calls.set(groupId, waiter)
    questionCalls.wait(groupId)
  },
  delete: (groupId: string): void => {
    calls.delete(groupId)
    questionCalls.end(groupId)
  },
}

/** The waiting call of the group, or undefined when no session waits on it any more. */
export const waiterOf = (groupId: string): Waiter | undefined => waiting.get(groupId)

/** Hands the agent its result; false when no session waits on the group any more. */
export function resumeGroup(groupId: string, result: PermissionResult): boolean {
  const waiter = waiting.get(groupId)
  waiting.delete(groupId)
  waiter?.resolve(result)
  return waiter !== undefined
}

const plural = (count: number, word: string) => `${String(count)} ${word}${count === 1 ? '' : 's'}`

async function titleOf(taskId: string): Promise<string> {
  return (await tasks.get(taskId))?.title ?? taskId
}

const trackExpired = (expired: readonly Question[]) => {
  for (const question of expired) {
    trackQuestionSettled(question, 'expired')
  }
}

/** Expires the group's open questions and records it; the reason says why the agent stopped. */
export async function expireGroup(groupId: string, reason: string): Promise<Question[]> {
  waiting.delete(groupId)
  const expired = await questions.expireGroup(groupId)
  trackExpired(expired)
  const [first] = expired
  if (first !== undefined) {
    await audit.record({
      actor: 'system',
      kind: 'task.question_expired',
      subject_type: 'task',
      subject_id: first.task_id,
      summary: `${plural(expired.length, 'question')} of task "${first.task_title}" expired: ${reason}`,
      detail: { title: first.task_title, group_id: groupId, questions: expired.length, reason },
    })
    await refreshBlocked(first.task_id)
  }
  return expired
}

/**
 * Waits for the group's answers, from before it is recorded; a stopped turn expires it. A turn
 * Seti's own stop cuts off leaves it open, so the answer still reaches the agent after the start.
 */
async function answersOf(groupId: string, waiter: Omit<Waiter, 'resolve'>, signals: readonly AbortSignal[]) {
  const signal = AbortSignal.any([...signals])
  return new Promise<PermissionResult>((resolve) => {
    const drop = () => {
      if (!waiting.has(groupId)) {
        return
      }
      if (stoppingForRestart()) {
        waiting.delete(groupId)
        resolve(EXPIRED)
        return
      }
      expireGroup(groupId, 'the agent stopped waiting')
        .catch((e: unknown) => {
          process.stderr.write(`questions: could not expire group ${groupId}: ${String(e)}\n`)
        })
        .finally(() => {
          resolve(EXPIRED)
        })
    }
    waiting.set(groupId, {
      ...waiter,
      resolve: (result) => {
        signal.removeEventListener('abort', drop)
        resolve(result)
      },
    })
    if (signal.aborted) {
      drop()
    } else {
      signal.addEventListener('abort', drop, { once: true })
    }
  })
}

type AskOptions = Parameters<CanUseTool>[2]

function newRows(taskId: string, groupId: string, asked: readonly AskedQuestion[], options: AskOptions) {
  return asked.map((question, position): NewQuestion => ({
    id: randomUUID(),
    group_id: groupId,
    task_id: taskId,
    subagent_id: options.agentID ?? null,
    tool_use_id: options.toolUseID,
    position,
    header: question.header,
    prompt: question.prompt,
    kind: isYesNo(question.options) && !question.multi ? 'yes_no' : 'choice',
    multi: question.multi,
    options: question.options,
  }))
}

async function auditAsked(taskId: string, stored: readonly Question[]): Promise<void> {
  trackQuestionsAsked(stored)
  const title = await titleOf(taskId)
  await audit.record({
    actor: 'agent',
    kind: 'task.question_asked',
    subject_type: 'task',
    subject_id: taskId,
    summary: `Task "${title}" asked ${plural(stored.length, 'question')}`,
    detail: {
      title,
      group_id: stored[0]?.group_id ?? null,
      questions: stored.length,
      headers: stored.map((question) => question.header),
      kinds: stored.map((question) => (question.multi ? 'choice_multi' : question.kind)),
    },
  })
}

/** The group a node's ask recorded before a restart, if still open, and the id a new one takes. */
async function groupFor(): Promise<{ again: boolean; groupId: string }> {
  const ask = askBeingAnswered()
  const known = ask === null ? [] : await questions.group(ask)
  if (ask !== null && known.some((question) => question.status === 'open')) {
    return { again: true, groupId: ask }
  }
  return { again: false, groupId: ask !== null && known.length === 0 ? ask : randomUUID() }
}

/** The text each question of the call asked, as Claude Code keys its answers. */
function askedText(input: Record<string, unknown>, position: number, fallback: string): string {
  const asked: unknown[] = Array.isArray(input.questions) ? input.questions : []
  const original = asked[position]
  return isRecord(original) && typeof original.question === 'string' ? original.question : fallback
}

/**
 * Away answers each question with the user's away words, recorded as Away's answer and never as a
 * pick among the options; null when the user is here.
 */
async function answeredAway(
  taskId: string,
  groupId: string,
  asked: readonly AskedQuestion[],
  { input, options }: { input: Record<string, unknown>; options: AskOptions },
): Promise<PermissionResult | null> {
  const [first] = asked
  const what = `${plural(asked.length, 'question')}: ${clip(first?.prompt ?? '', 120)}`
  const key = askKey(
    'question',
    asked.map((question) => question.prompt),
  )
  const text = await answerIfAway(taskId, { outcome: 'answered', key, what })
  if (text === null) {
    return null
  }
  const stored = await questions.open(newRows(taskId, groupId, asked, options))
  await auditAsked(taskId, stored)
  for (const question of stored) {
    await questions.answer(question.id, { selected: [], other: text }, 'away')
  }
  const answers = Object.fromEntries(
    asked.map((question, position) => [askedText(input, position, question.prompt), text]),
  )
  return { behavior: 'allow', updatedInput: { ...input, answers } }
}

/**
 * Records an AskUserQuestion call as a group of questions and holds it until they are settled,
 * unless Away answers it. A node's ask names the group, so the same ask sent again after a
 * restart waits on that group.
 */
export async function askQuestions(
  taskId: string,
  input: Record<string, unknown>,
  options: AskOptions,
  session: AbortSignal,
): Promise<PermissionResult> {
  const asked = askedQuestions(input)
  if (asked === null) {
    return BAD_INPUT
  }
  const { again, groupId } = await groupFor()
  const away = again ? null : await answeredAway(taskId, groupId, asked, { input, options })
  if (away !== null) {
    return away
  }
  const answer = answersOf(groupId, { taskId, input }, [options.signal, session])
  try {
    if (again) {
      await refreshBlocked(taskId)
      return await answer
    }
    const stored = await questions.open(newRows(taskId, groupId, asked, options))
    await auditAsked(taskId, stored)
    if (waiting.has(groupId)) {
      await refreshBlocked(taskId)
    } else if (!stoppingForRestart()) {
      await expireGroup(groupId, 'the agent stopped waiting')
    }
    return await answer
  } finally {
    waiting.delete(groupId)
  }
}

/**
 * A secret question and an MCP server's question cannot outlive their call, which takes the
 * answer straight from the user; startup expires those a restart left open. Other questions stay
 * open for a late answer.
 */
export async function expireCallBoundLeftovers(asked: ReadonlySet<string> = new Set()): Promise<void> {
  const expired = await questions.expireCallBound([...asked])
  trackExpired(expired)
  if (expired.length > 0) {
    await audit.record({
      actor: 'system',
      kind: 'task.question_expired',
      subject_type: 'system',
      summary: `Expired ${plural(expired.length, 'question')} a restart cut off`,
      detail: { questions: expired.length, reason: 'restart' },
    })
  }
}

/** One question of an MCP server's, as Seti puts it to the user. */
export type ServerQuestion = Pick<NewQuestion, 'header' | 'prompt' | 'kind' | 'multi' | 'options'>

/**
 * Records an MCP server's questions as a group the user answers and holds the server's call
 * until they are settled; resolves with the settled group, or null when the call stopped waiting.
 */
export async function askServerQuestions(
  taskId: string,
  call: { server: string; callId: string },
  asked: readonly ServerQuestion[],
  signals: readonly AbortSignal[],
): Promise<Question[] | null> {
  const { again, groupId } = await groupFor()
  const answer = answersOf(groupId, { taskId, input: {} }, signals)
  try {
    if (!again) {
      const rows = asked.map((question, position): NewQuestion => ({
        ...question,
        id: randomUUID(),
        group_id: groupId,
        task_id: taskId,
        subagent_id: null,
        tool_use_id: call.callId,
        position,
        server: call.server,
      }))
      await questions.open(rows)
    }
    if (waiting.has(groupId)) {
      await refreshBlocked(taskId)
    } else if (!stoppingForRestart()) {
      await expireGroup(groupId, 'the agent stopped waiting')
    }
    const result = await answer
    return result === EXPIRED ? null : await questions.group(groupId)
  } finally {
    waiting.delete(groupId)
  }
}

const ASKING =
  'Do not ask for a go-ahead on work that is reversible and inside what the user asked: do it and ' +
  'say what you did. When one option is clearly the one you recommend, take it and name the choice ' +
  'in your reply. Ask only when the choice cannot be undone, acts outward (sends, publishes, ' +
  'deletes, spends, deploys, merges or changes shared or production systems), changes the scope, ' +
  'or the options are genuinely balanced. ' +
  'When you do need the user to decide or tell you something before you can go on, ask with ' +
  "Seti's ask_question tool instead of writing the question in your reply. Seti collects every " +
  "agent's questions in one Requests view; your call waits there and its result carries the " +
  'answers. Give each question two to four short options, since the user can always answer in ' +
  'their own words instead; for a yes or no question make the options exactly Yes and No. Ask ' +
  'related questions together, up to four in one call. Before an outward or irreversible action, ' +
  'ask one Yes or No question that says what you will do, with any risk in the option ' +
  "description. Run an action that needs the user's yes (a merge, a push, a send) as a call of its own, " +
  'without pipes, substitutions or loops around it, because the user reads that call as the request; ' +
  'run checks before and after it in separate calls. Never end a turn with a question or a "should I" offer in your reply: take a next ' +
  'step that is reversible and inside the request, and name any other as a suggestion. If you ' +
  'recommend an option, put it first and end its label with (Recommended); Seti picks it for the ' +
  'user to confirm. To ask the ' +
  'user for a secret, token or password, or a new value of one the service refuses, use ask_secret; ' +
  'never ask for one in your reply or with ask_question.'

/** Tells every agent when a question is worth asking, and to ask it through ask_question. */
export const questionsContext = (): string => ASKING
