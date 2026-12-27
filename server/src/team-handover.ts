import {
  clip,
  oneLine,
  type Task,
  type TeamDelivery,
  type TeamDeliveryMode,
  type TeamInput,
  type TeamMessage,
} from '@seti/shared'
import { audit } from './audit.js'
import { inBackground } from './background.js'
import { tasks, transaction } from './db.js'
import { errorText } from './error-text.js'
import { HttpError } from './http.js'
import { appendMessage, isRunning, runAutoTurn } from './runner.js'
import { taskInputs } from './store/inputs.js'
import {
  teamDeliveries,
  teamMembers,
  teamMessages,
  type DeliveryOutcome,
  type HandOverTerms,
  type MemberRow,
  type NewTeamMessage,
} from './store/team.js'
import { inLane, outsideLane } from './task-lane.js'
import { authorLabel, speakerOf } from './team-author.js'
import { publishTeam } from './team-events.js'
import { auditReceipt } from './user-receipts.js'
import { signalWorkspaces } from './workspace/dir.js'

/** Posts take turns here, so each agent gets messages in the order they were stored. */
const POSTS_LANE = 'group chat posts'
const TITLE_CHARS = 140

/** One task a message goes to, and how. */
export interface Plan extends HandOverTerms {
  task: Task
  member: MemberRow
}

interface HandOver {
  id: number
  message: TeamMessage
  target: Plan
  planned: DeliveryOutcome
  /** Set when a restart came between storing the message and settling the delivery. */
  restarted?: { resuming: boolean }
}

/** Deliveries this process hands over now, which taking up open ones leaves alone. */
const underway = new Set<number>()

function inputFor(message: TeamMessage, { kind, receipt }: Pick<Plan, 'kind' | 'receipt'>): TeamInput {
  const who = speakerOf(message)
  const title =
    kind === 'direct' ? `${who} sent you a direct message` : `${who} in the group chat: ${oneLine(message.text)}`
  return {
    source: 'team',
    kind,
    message_id: message.id,
    subject: authorLabel(message),
    title: clip(title, TITLE_CHARS),
    body: message.text,
    url: null,
    ...(receipt === undefined ? {} : { receipt: { ...receipt, cited_at: message.created_at } }),
  }
}

/** What handing the message to the task as it is now would do. */
function outcomeNow({ task, skip, hold, priority, startIdle }: Plan): DeliveryOutcome {
  if (skip !== null) {
    return { mode: 'skipped', reason: skip }
  }
  if (hold !== null) {
    return { mode: 'held', reason: hold }
  }
  if (isRunning(task.id)) {
    return { mode: priority, reason: null }
  }
  return startIdle ? { mode: 'start', reason: null } : { mode: 'held', reason: 'idle' }
}

/** Records the message in the task's transcript, once; false when the agent has read it already. */
async function noted({ message, target, restarted }: HandOver): Promise<boolean> {
  const { id } = target.task
  if (restarted !== undefined && (await taskInputs.hasTeamMessage(id, message.id))) {
    return (await taskInputs.waitingTeamMessages(id, [message.id])).has(message.id)
  }
  await appendMessage(id, { kind: 'input', payload: inputFor(message, target) })
  return true
}

/** Hands the message to the agent as the plan says; an agent resuming takes it with that turn. */
async function reach(handOver: HandOver): Promise<DeliveryOutcome> {
  const { target, planned, restarted } = handOver
  if (target.skip === null && !(await noted(handOver))) {
    return planned
  }
  const outcome = outcomeNow(target)
  if (outcome.mode === 'held' || outcome.mode === 'skipped') {
    return outcome
  }
  if (restarted?.resuming === true) {
    return { mode: 'held', reason: 'restart' }
  }
  try {
    await runAutoTurn(target.task.id, { priority: target.priority })
    return outcome
  } catch (e) {
    return { mode: 'held', reason: e instanceof HttpError ? e.message : 'busy' }
  }
}

const MODE_WORDS: Record<TeamDeliveryMode, string> = {
  now: 'joined the running turn of',
  next: 'reached at its next step',
  start: 'started a turn of',
  held: 'waits for the next turn of',
  skipped: 'was not handed to',
}

/** Records and audits what became of the delivery together; false when that was done before. */
async function settle({ id, message, target }: HandOver, { mode, reason }: DeliveryOutcome): Promise<boolean> {
  const { task, member } = target
  const why = reason === null ? '' : ` (${reason})`
  return audit.recordWith(
    async (tx) => teamDeliveries.settle(tx, id, { mode, reason }),
    (settled) =>
      settled
        ? {
            actor: 'system',
            kind: 'team.message_delivered',
            subject_type: 'task',
            subject_id: task.id,
            summary: `Team message from ${authorLabel(message)} ${MODE_WORDS[mode]} task "${task.title}"${why}`,
            detail: { message_id: String(message.id), title: task.title, handle: member.handle, mode, reason },
          }
        : null,
  )
}

async function carryOut(handOver: HandOver): Promise<void> {
  const { message, target, planned } = handOver
  const outcome = await reach(handOver).catch((e: unknown): DeliveryOutcome => {
    process.stderr.write(`team: message ${String(message.id)} to task ${target.task.id}: ${errorText(e)}\n`)
    return { mode: 'skipped', reason: 'failed' }
  })
  if (!(await settle(handOver, outcome))) {
    return
  }
  if (target.receipt !== undefined && outcome.mode !== 'skipped') {
    await auditReceipt(message, { kind: 'task', task: target.task, member: target.member }, target.receipt)
    publishTeam({ type: 'receipt', message_id: message.id })
  }
  const asPlanned = outcome.mode === planned.mode && outcome.reason === planned.reason
  if (message.author_task_id !== null && !asPlanned) {
    signalWorkspaces('chat', message.author_task_id)
  }
}

/** Takes the task's next place in its lane at once and hands the message over when it comes up. */
function start(handOver: HandOver): void {
  const { id, message, target } = handOver
  underway.add(id)
  inBackground(`team: message ${String(message.id)} to task ${target.task.id}`, async () => {
    try {
      await outsideLane(async () => inLane(target.task.id, async () => carryOut(handOver)))
    } finally {
      underway.delete(id)
    }
  })
}

/**
 * Stores a message together with what it is set to do for each task, publishes and audits it,
 * and returns that plan. Handing it over goes on in the background, each task in its own lane;
 * the delivery then takes the mode and reason it really had, and a restart takes up open ones.
 */
export async function storeAndHandOver(
  draft: NewTeamMessage,
  plan: () => Promise<Plan[]>,
  auditStored: (message: TeamMessage) => Promise<void>,
): Promise<{ message: TeamMessage; deliveries: TeamDelivery[] }> {
  return inLane(POSTS_LANE, async () => {
    const targets = (await plan()).map((target) => ({ target, planned: outcomeNow(target) }))
    const { message, ids } = await transaction(async (tx) => {
      const stored = await teamMessages.insert(draft, tx)
      const rows = targets.map(({ target: { task, member: _, ...terms }, planned }) => ({
        task_id: task.id,
        planned,
        terms,
      }))
      return { message: stored, ids: await teamDeliveries.open(tx, stored, rows) }
    })
    publishTeam({ type: 'message', message })
    const audited = auditStored(message)
    for (const each of targets) {
      const id = ids.get(each.target.task.id)
      if (id !== undefined) {
        start({ id, message, ...each })
      }
    }
    await audited
    const deliveries = targets.map(({ target, planned }) => ({
      task_id: target.task.id,
      handle: target.member.handle,
      ...planned,
    }))
    return { message, deliveries }
  })
}

/**
 * Takes up deliveries a restart left open, oldest message first, and returns once each has its
 * place in its task's lane. Tasks in `resuming` only get the message in their transcript: the
 * turn that resumes them brings it along.
 */
export async function takeUpHandOvers(resuming: readonly string[] = []): Promise<void> {
  await inLane(POSTS_LANE, async () => {
    const live = new Set(underway)
    const left = (await teamDeliveries.listOpen()).filter(({ id }) => !live.has(id))
    for (const { id, message_id, task_id, planned, terms } of left) {
      const [message, task, member] = await Promise.all([
        teamMessages.get(message_id),
        tasks.get(task_id),
        teamMembers.get(task_id),
      ])
      if (message !== undefined && task !== undefined && member !== undefined) {
        const target = { ...terms, task, member }
        start({ id, message, target, planned, restarted: { resuming: resuming.includes(task_id) } })
      }
    }
  })
}
