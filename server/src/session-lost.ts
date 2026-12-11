import {
  RUNTIME_NAMES,
  type MessageBody,
  type MessageRow,
  type NodeAnswer,
  type NodeAsk,
  type Task,
} from '@seti/shared'
import { audit } from './audit.js'
import { tasks } from './db.js'
import { rewinds } from './store/rewinds.js'

type Append = (taskId: string, body: MessageBody) => Promise<MessageRow>

/** Builds the brief of an agent's work, as Continue on gives it; createApp names the builder. */
let briefOf: ((task: Task) => Promise<string>) | null = null

export function registerLostBrief(build: (task: Task) => Promise<string>): void {
  briefOf = build
}

/** Why a rewind waiting on the gone session cannot apply. */
const REWIND_GONE = 'The runtime no longer has the conversation this rewind was to go back in'

/** What the agent reads before its brief in the new session. */
const PREFACE =
  'Your runtime no longer had your earlier conversation, so Seti started a new session for you in ' +
  'the same folders. Your folders, links and conversation in Seti stay the same.'

/** The transcript's note where the agent goes on in a new session. */
const lostNote = (runtime: string): string =>
  `${runtime} could not resume the earlier conversation, so the agent continues in a new session ` +
  'with a brief of its work. The conversation above stays here.'

/**
 * Records that the runtime no longer has the agent's session: a note in the transcript, a pending
 * rewind refused and an audit record by Seti. Answers the brief the new session starts with.
 */
export async function sessionLost(
  taskId: string,
  { session, seen }: NodeAsk<'session.lost'>,
  append: Append,
): Promise<NodeAnswer<'session.lost'>> {
  const task = await tasks.get(taskId)
  if (task === undefined || briefOf === null) {
    throw new Error(task === undefined ? 'Task was deleted before its session started' : 'No brief builder')
  }
  const pending = await rewinds.pending(taskId)
  if (pending !== undefined) {
    await rewinds.settle(pending.id, 'refused', REWIND_GONE)
  }
  const brief = `${PREFACE}\n\n${await briefOf(task)}`
  const runtime = RUNTIME_NAMES[task.runtime]
  await append(taskId, { kind: 'seti', payload: { error: lostNote(runtime), session: 'fresh' } })
  await audit.record({
    actor: 'system',
    kind: 'task.session_lost',
    subject_type: 'task',
    subject_id: taskId,
    summary: `Started a new session for task "${task.title}"`,
    detail: { title: task.title, runtime: task.runtime, session, seen, reason: `${runtime} no longer had the session` },
  })
  return { brief }
}
