import {
  answerText,
  type Question,
  type QuestionAnswer,
  type QuestionAnswerer,
  type QuestionAnswerItem,
  type SetiInput,
} from '@seti/shared'
import type { AskerState } from './analytics/requests.js'
import type { Db } from './db.js'
import { isAsyncAsk } from './question-calls.js'
import { appendMessage } from './session-ingest.js'
import { taskInputs } from './store/inputs.js'
import { questions } from './store/questions.js'
import { inLane } from './task-lane.js'

const SOON_MS = 60_000

/**
 * How the asking agent stood when its ask_question was settled: whether it was working, and
 * whether it ended its turn within a minute of asking and has stayed idle since.
 */
export async function askerState(question: Question): Promise<AskerState | undefined> {
  const asker = await questions.askerOf(question.task_id)
  if (asker === undefined) {
    return undefined
  }
  const running = asker.status === 'running'
  const ended = asker.turn_ended_at === null ? Number.NaN : Date.parse(asker.turn_ended_at)
  const asked = Date.parse(question.created_at)
  return { agent_running: running, ended_turn_soon: !running && ended >= asked && ended - asked <= SOON_MS }
}

/** One answer or dismissal of the user's, with the question it settles. */
export interface SettleItem {
  question: Question
  item: QuestionAnswerItem
}

const answerOf = (item: Extract<QuestionAnswerItem, { action: 'answer' }>): QuestionAnswer => ({
  selected: [...new Set(item.selected)],
  other: item.other,
})

/** Answers or dismisses one open question, in `db`'s transaction if given. */
async function settleItem({ question, item }: SettleItem, by: QuestionAnswerer, db?: Db) {
  return item.action === 'answer'
    ? questions.answer(question.id, answerOf(item), by, db)
    : questions.dismiss(question.id, by, db)
}

const TITLES: Record<QuestionAnswerer, (verb: string) => string> = {
  user: (verb) => `The user ${verb} your questions`,
  ea: (verb) => `The EA ${verb} your questions on the user's word`,
  away: (verb) => `Away ${verb} your questions`,
}

/** What the transcript shows of the update: each question's header and how it was settled. */
function answeredInput(groupId: string, settled: readonly Question[], by: QuestionAnswerer): SetiInput {
  const dismissed = settled.every((question) => question.status === 'dismissed')
  return {
    source: 'seti',
    kind: 'answered',
    request_id: groupId,
    subject: settled.map((question) => question.header).join(', '),
    title: TITLES[by](dismissed ? 'dismissed' : 'answered'),
    body: settled
      .map((question) => {
        const answer = question.status === 'answered' && question.answer !== null ? answerText(question.answer) : null
        return `${question.header}: ${answer ?? 'dismissed'}`
      })
      .join('\n'),
    url: null,
  }
}

/** Another send settled the questions first, so this one writes no update. */
class NothingSettled extends Error {}

/** A question as it reads once the item settles it, for the update written beside the settle. */
function asSettled({ question, item }: SettleItem, by: QuestionAnswerer): Question {
  const answer = item.action === 'answer' ? answerOf(item) : null
  return { ...question, status: answer === null ? 'dismissed' : 'answered', answer, answered_by: by }
}

/**
 * Settles the last open questions of an agent's ask_question group and records the update that
 * carries their answers in one transaction, so a restart can never leave the answers settled with
 * no update to take them to the agent. Returns the questions it settled.
 */
async function settleAsk(groupId: string, items: readonly SettleItem[], by: QuestionAnswerer): Promise<Question[]> {
  const [first] = items
  if (first === undefined) {
    return []
  }
  const taskId = first.question.task_id
  const group = await questions.group(groupId)
  const mine = new Map(items.map((each) => [each.question.id, each]))
  const after = group.map((question) => {
    const each = mine.get(question.id)
    return each === undefined ? question : asSettled(each, by)
  })
  const settled: Question[] = []
  const write = async () =>
    appendMessage(taskId, { kind: 'input', payload: answeredInput(groupId, after, by) }, [], async (db) => {
      for (const each of items) {
        const done = await settleItem(each, by, db)
        if (done !== undefined) {
          settled.push(done)
        }
      }
      if (settled.length === 0) {
        throw new NothingSettled()
      }
    })
  try {
    await inLane(taskId, write)
  } catch (e) {
    if (!(e instanceof NothingSettled)) {
      throw e
    }
  }
  return settled
}

/**
 * Splits a send into the items that settle the last open questions of an ask_question group,
 * by group, and every other item.
 */
async function splitCompleting(open: readonly SettleItem[]) {
  const byGroup = new Map<string, SettleItem[]>()
  for (const each of open) {
    if (isAsyncAsk(each.question)) {
      byGroup.set(each.question.group_id, [...(byGroup.get(each.question.group_id) ?? []), each])
    }
  }
  const completing = new Map<string, SettleItem[]>()
  for (const [groupId, items] of byGroup) {
    const ids = new Set(items.map((each) => each.question.id))
    const group = await questions.group(groupId)
    if (group.every((question) => question.status !== 'open' || ids.has(question.id))) {
      completing.set(groupId, items)
    }
  }
  const rest = open.filter((each) => !completing.has(each.question.group_id))
  return { completing, rest }
}

/**
 * Settles every item: the ones that finish an ask_question group together with the update that
 * takes its answers to the agent, the rest one by one. Returns the questions it settled and the
 * agents that have answers to deliver.
 */
export async function settleAll(open: readonly SettleItem[], by: QuestionAnswerer) {
  const { completing, rest } = await splitCompleting(open)
  const settled: Question[] = []
  for (const each of rest) {
    const done = await settleItem(each, by)
    if (done !== undefined) {
      settled.push(done)
    }
  }
  const answered = new Set<string>()
  for (const [groupId, items] of completing) {
    const done = await settleAsk(groupId, items, by)
    settled.push(...done)
    for (const question of done) {
      answered.add(question.task_id)
    }
  }
  return { settled, answered }
}

/**
 * Records the update for an ask_question group settled some other way, once all of it is
 * settled and no update carries it yet; true when one now waits for the agent.
 */
export async function noteIfAnswered(groupId: string): Promise<boolean> {
  const group = await questions.group(groupId)
  const [first] = group
  if (first === undefined || group.some((question) => question.status === 'open' || question.status === 'expired')) {
    return false
  }
  const by = first.answered_by ?? 'user'
  return inLane(first.task_id, async () => {
    if (await taskInputs.answerNoted(first.task_id, groupId)) {
      return false
    }
    await appendMessage(first.task_id, { kind: 'input', payload: answeredInput(groupId, group, by) })
    return true
  })
}
