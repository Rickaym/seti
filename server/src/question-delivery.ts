import {
  answerText,
  type Question,
  type QuestionAnswer,
  type QuestionAnswerer,
  type QuestionAnswerItem,
  type SetiInput,
} from '@seti/shared'
import type { AskerState } from './analytics/requests.js'
import { messages, now, transaction, type Db } from './db.js'
import { isAsyncAsk } from './question-calls.js'
import { taskInputs } from './store/inputs.js'
import { insertMessage } from './store/message-insert.js'
import { questions } from './store/questions.js'
import { publish } from './task-events.js'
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

/** What the transcript shows of the update: each question's header and how it was settled. */
function answeredInput(groupId: string, group: readonly Question[]): SetiInput {
  const dismissed = group.every((question) => question.status === 'dismissed')
  const verb = dismissed ? 'dismissed' : 'answered'
  const byEa = group.some((question) => question.answered_by === 'ea')
  return {
    source: 'seti',
    kind: 'answered',
    request_id: groupId,
    subject: group.map((question) => question.header).join(', '),
    title: byEa ? `The EA ${verb} your questions on the user's word` : `The user ${verb} your questions`,
    body: group
      .map((question) => {
        const answer = question.status === 'answered' && question.answer !== null ? answerText(question.answer) : null
        return `${question.header}: ${answer ?? 'dismissed'}`
      })
      .join('\n'),
    url: null,
  }
}

const settledAll = (group: readonly Question[]) =>
  group.length > 0 && group.every((question) => question.status === 'answered' || question.status === 'dismissed')

/** What one locked pass over a group did: the questions it settled and the update it wrote. */
interface GroupPass {
  settled: Question[]
  noted: number | null
}

/**
 * Settles items of one ask_question group under a lock on its rows and, once the whole group is
 * settled, writes the update that takes its answers to the agent, all in one transaction: two
 * sends that each settle part of the group, or a restart between, can never leave it settled
 * with no update. `again` writes a fresh update even though one was written before.
 */
async function passGroup(
  { groupId, taskId }: { groupId: string; taskId: string },
  items: readonly SettleItem[],
  by: QuestionAnswerer,
  again = false,
) {
  const pass = await inLane(taskId, async () =>
    transaction(async (tx): Promise<GroupPass> => {
      await questions.lockGroup(groupId, tx)
      const settled: Question[] = []
      for (const each of items) {
        const done = await settleItem(each, by, tx)
        if (done !== undefined) {
          settled.push(done)
        }
      }
      const group = await questions.group(groupId, tx)
      const due = settledAll(group) && (again || !(await taskInputs.answerNoted(taskId, groupId, tx)))
      const body = { kind: 'input' as const, payload: answeredInput(groupId, group) }
      const noted = due ? await insertMessage(tx, { taskId, body, outward: [], createdAt: now() }) : null
      return { settled, noted }
    }),
  )
  const row = pass.noted === null ? undefined : await messages.get(taskId, pass.noted)
  if (row !== undefined) {
    publish(taskId, { type: 'message', row })
  }
  return pass
}

/**
 * Settles every item: an ask_question group's items under its lock, together with the update its
 * last answer brings, and the rest one by one. Returns the questions it settled and the agents
 * that now have answers to read.
 */
export async function settleAll(open: readonly SettleItem[], by: QuestionAnswerer) {
  const byGroup = new Map<string, SettleItem[]>()
  const settled: Question[] = []
  for (const each of open) {
    if (isAsyncAsk(each.question)) {
      byGroup.set(each.question.group_id, [...(byGroup.get(each.question.group_id) ?? []), each])
      continue
    }
    const done = await settleItem(each, by)
    if (done !== undefined) {
      settled.push(done)
    }
  }
  const answered = new Set<string>()
  for (const [groupId, items] of byGroup) {
    const taskId = items[0]?.question.task_id ?? ''
    const pass = await passGroup({ groupId, taskId }, items, by)
    settled.push(...pass.settled)
    if (pass.noted !== null) {
      answered.add(taskId)
    }
  }
  return { settled, answered }
}

/**
 * Startup: writes the update of each ask_question group that is settled with none, as nothing
 * can leave one so but a fault, and returns the agents that now have answers to read.
 */
export async function noteMissedAnswers(): Promise<Set<string>> {
  const answered = new Set<string>()
  for (const { group_id: groupId, task_id: taskId } of await questions.settledAsksWithoutUpdate()) {
    if ((await passGroup({ groupId, taskId }, [], 'user')).noted !== null) {
      answered.add(taskId)
    }
  }
  return answered
}

/**
 * After a rewind of the conversation: the answers to questions asked before the rewound part
 * that the agent read inside it are gone from its conversation, so each goes again as a fresh
 * update; true when one now waits for the agent.
 */
export async function resendRewoundAnswers(taskId: string, rewindId: number): Promise<boolean> {
  let any = false
  for (const groupId of await taskInputs.answersReadInRewind(taskId, rewindId)) {
    any = (await passGroup({ groupId, taskId }, [], 'user', true)).noted !== null || any
  }
  return any
}

/**
 * The questions, each settled ask_question marked while its agent has not read its answers yet:
 * the user answered, and the agent will read it with its next step or turn.
 */
export async function withUnreadAnswers(listed: readonly Question[]): Promise<Question[]> {
  const settled = listed.filter((question) => isAsyncAsk(question) && question.status !== 'open')
  const unread = new Set<string>()
  for (const taskId of new Set(settled.map((question) => question.task_id))) {
    for (const groupId of await taskInputs.unreadAnswerGroups(taskId)) {
      unread.add(groupId)
    }
  }
  return listed.map((question) =>
    settled.includes(question) && unread.has(question.group_id)
      ? { ...question, unread_by_agent: true as const }
      : question,
  )
}
