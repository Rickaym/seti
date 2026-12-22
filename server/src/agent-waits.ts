import {
  type AgentInput,
  type AgentInputKind,
  type MessageRow,
  type Task,
  type TaskStatus,
  agentTexts,
  clip,
  rowEvents,
} from '@seti/shared'
import { currentRequestSource } from './access.js'
import { refuseArchived } from './archive-guard.js'
import { audit } from './audit.js'
import { inBackground } from './background.js'
import { takeHeldWait } from './crew/delegate-wait.js'
import { messages, now, tasks } from './db.js'
import { noticeAwaitedTurn } from './ea-turn-watch.js'
import { HttpError } from './http.js'
import { deliverInputs } from './inputs.js'
import { agentWaits, type AgentWait } from './store/agent-waits.js'
import { teamMembers } from './store/team.js'
import { onAnyTaskEvent } from './task-events.js'
import { outsideLane } from './task-lane.js'

/** Waits one agent or the EA may have pending at once. */
const WAITS_MAX = 20
/** The most of an agent's final message an update carries. */
const FINAL_CHARS = 4000
const FINAL_SCAN = 40
/** The most of the first line of its final message a waiter that only shares the chat gets. */
const PEER_LINE_CHARS = 140

/** Who hears back: an agent by task id, or the EA's inbox for null. */
type WaiterId = string | null

/**
 * The agent or the EA making the current request, once it can take one more wait; the user never
 * waits through Seti.
 */
export async function requestWaiter(): Promise<WaiterId> {
  const source = currentRequestSource()
  if (source?.via !== 'agent' && source?.via !== 'ea') {
    throw new HttpError(400, 'Only an agent or the EA can ask to hear when an agent ends its turn')
  }
  const waiter = source.via === 'agent' ? source.taskId : null
  const task = waiter === null ? undefined : await tasks.get(waiter)
  if (task !== undefined) {
    refuseArchived(task)
    if (task.input_mode === 'off') {
      throw new HttpError(409, 'Your updates are off, so Seti could not tell you; ask the user to turn them on')
    }
  }
  if ((await agentWaits.count(waiter)) >= WAITS_MAX) {
    throw new HttpError(409, `At most ${String(WAITS_MAX)} waits can be pending at once`)
  }
  return waiter
}

/**
 * Has Seti tell the waiter, the requesting agent or EA by default, once, when the target's
 * current turn ends, or its next one while it is idle.
 */
export async function awaitTurnEnd(target: Task, ready?: WaiterId): Promise<AgentWait> {
  refuseArchived(target)
  const waiter = ready === undefined ? await requestWaiter() : ready
  if (waiter === target.id) {
    throw new HttpError(409, 'An agent cannot wait for its own turn to end')
  }
  const wait = await agentWaits.add(waiter, target.id, now())
  await audit.record({
    actor: 'user',
    kind: 'task.wait_added',
    subject_type: 'task',
    subject_id: target.id,
    summary: `Asked to hear when task "${target.title}" ends its turn`,
    detail: { title: target.title, waiter: waiter ?? 'ea' },
  })
  return wait
}

/** Drops a wait set up for a message that could not be sent. */
export const dropWait = async (wait: AgentWait) => agentWaits.remove(wait.id)

const textOf = (row: MessageRow) => agentTexts(rowEvents(row)).join('\n')

/** The agent's last words of its own, cut to a size an update can carry. */
async function finalMessage(taskId: string): Promise<string> {
  const page = await messages.page(taskId, FINAL_SCAN)
  const text = page.messages.map(textOf).findLast((words) => words.trim() !== '') ?? ''
  return text.length <= FINAL_CHARS ? text : `${text.slice(0, FINAL_CHARS)}\n[... cut]`
}

const ENDINGS: Record<AgentInputKind, string> = {
  idle: 'finished its turn',
  error: 'stopped with an error',
  stopped: 'was stopped',
}

const kindOf = (status: TaskStatus): AgentInputKind => (status === 'idle' || status === 'error' ? status : 'stopped')

/**
 * The end of a turn in full, and as a waiter below Full that did not start the agent hears it:
 * how it ended and the first line of its final message, or no words of a muted agent.
 */
async function agentInputs(task: Task, status: TaskStatus): Promise<Record<'whole' | 'peer', AgentInput>> {
  const kind = kindOf(status)
  const words = await finalMessage(task.id)
  const error = kind === 'error' && task.last_error !== null ? `Error: ${task.last_error}` : ''
  const line = words.split('\n').find((part) => part.trim() !== '') ?? ''
  const input: AgentInput = {
    source: 'agent',
    kind,
    task_id: task.id,
    subject: task.title,
    title: `${task.title} ${ENDINGS[kind]}`,
    body: [error, words].filter((part) => part !== '').join('\n\n'),
    url: null,
  }
  const muted = (await teamMembers.get(task.id))?.muted === true
  return { whole: input, peer: { ...input, body: muted ? '' : clip(line.trim(), PEER_LINE_CHARS), peer: true } }
}

/** Whether the waiter reads the agent's transcript: at Full, or as the agent that started it. */
async function readsTranscript(waiterId: string, task: Task): Promise<boolean> {
  return task.delegated_by === waiterId || (await tasks.get(waiterId))?.seti_control === 'full'
}

async function deliver(task: Task, status: TaskStatus, waits: readonly AgentWait[]): Promise<void> {
  const inputs = await agentInputs(task, status)
  for (const wait of waits) {
    const inCall = takeHeldWait(wait.id)
    if (inCall !== undefined) {
      inCall(inputs.whole)
    } else if (wait.waiter_id === null) {
      await noticeAwaitedTurn(task, status)
    } else {
      const input = (await readsTranscript(wait.waiter_id, task)) ? inputs.whole : inputs.peer
      await deliverInputs(wait.waiter_id, [input])
    }
  }
}

/** A turn's end, but not a limit wait, goes once to each who waited for it, in its own lane. */
export async function deliverAgentWaits(taskId: string, status: TaskStatus): Promise<void> {
  if (status === 'waiting') {
    return
  }
  const waits = await agentWaits.take(taskId)
  const task = waits.length === 0 ? undefined : await tasks.get(taskId)
  if (task !== undefined) {
    inBackground(`agent waits: task ${taskId}`, async () => outsideLane(async () => deliver(task, status, waits)))
  }
}

/** Archiving an agent cancels the waits by it and on it. */
export function cancelWaitsOnArchive(): void {
  onAnyTaskEvent((taskId, event) => {
    if (event.type === 'archived' && event.archived) {
      inBackground(`agent waits: task ${taskId}`, async () => agentWaits.cancelFor(taskId))
    }
  })
}
