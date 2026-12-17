import {
  DESK_SUBMISSION_LIMITS,
  deskPersonName,
  submissionValues,
  type DeskSubmissionAccepted,
  type DeskSubmissionInput,
  type TaskStatus,
} from '@seti/shared'
import { currentRequestSource } from './access.js'
import { audit } from './audit.js'
import { now } from './db.js'
import { refusalOf, refused } from './desk-submission-caps.js'
import { fromOf, NUDGE, submissionPrompt } from './desk-submission-frame.js'
import { closeWaiting } from './desk-waiting.js'
import { getDesk } from './desks.js'
import { errorText } from './error-text.js'
import { describeIssues, HttpError } from './http.js'
import { runTurn, runTurnWhenIdle } from './session-control.js'
import { isRunning } from './session-mirror.js'
import { deskSubmissions, type DeskSubmissionRow } from './store/desk-submissions.js'
import { requireTask } from './tasks.js'

const ONLY_PEOPLE =
  'Only a person signed in to Seti sends to a desk; the EA and agents reach agents through the group chat'

/**
 * Who sends this submission, as Seti knows them: the identity proxy's identity, the passkey's
 * name, or the local sign-in. The EA, agents, mods and paired devices are refused.
 */
function personOf(): string {
  const source = currentRequestSource()
  switch (source?.via) {
    case 'public':
      return deskPersonName(source.identity)
    case 'session':
      return source.passkey ?? 'a removed passkey'
    case 'local':
    case undefined:
      return 'local sign-in'
    case 'ea':
    case 'agent':
    case 'mod':
    case 'device':
      throw new HttpError(403, ONLY_PEOPLE)
  }
}

async function audited(
  task: { id: string; title: string },
  kind: 'task.desk_nudged' | 'task.desk_unanswered',
  row: DeskSubmissionRow,
) {
  await audit.record({
    actor: 'system',
    kind,
    subject_type: 'task',
    subject_id: task.id,
    summary:
      kind === 'task.desk_nudged'
        ? `Asked task "${task.title}" for a card for desk submission ${String(row.id)}`
        : `Desk submission ${String(row.id)} to task "${task.title}" got no card`,
    detail: { title: task.title, submission: row.id },
  })
}

/**
 * Starts the agent's next waiting submission in a turn of its own, when the agent is idle and
 * none runs; a submission that cannot start goes back first in line.
 */
async function dispatchDesk(taskId: string): Promise<void> {
  if (isRunning(taskId)) {
    return
  }
  const stale = await deskSubmissions.running(taskId)
  if (stale !== undefined) {
    if ((await requireTask(taskId)).status === 'waiting') {
      return
    }
    await settle(taskId, stale)
  }
  const { desk, enabled } = await getDesk(taskId)
  if (desk === null || !enabled) {
    return
  }
  const before = new Date(Date.now() - DESK_SUBMISSION_LIMITS.waitMs).toISOString()
  await closeWaiting(await requireTask(taskId), 'expired', before)
  const next = await deskSubmissions.startNext(taskId, now())
  if (next === undefined) {
    return
  }
  try {
    const prompt = submissionPrompt(next, desk.definition)
    if ((await runTurnWhenIdle(taskId, prompt, { from: fromOf(next.person) })) === 'busy') {
      await deskSubmissions.unstart(next.id)
    }
  } catch (e) {
    await deskSubmissions.unstart(next.id)
    process.stderr.write(`could not start desk submission ${String(next.id)}: ${errorText(e)}\n`)
  }
}

/** Ends a running submission: answered when its turns showed a card, else unanswered. */
async function settle(taskId: string, row: DeskSubmissionRow): Promise<void> {
  const answered = (await deskSubmissions.cards(row.id)) > 0
  await deskSubmissions.finish(row.id, answered ? 'answered' : 'unanswered', now())
  if (!answered) {
    await audited(await requireTask(taskId), 'task.desk_unanswered', row)
  }
}

/**
 * After a turn: a submission's turn that showed no card gets one nudge, else ends unanswered.
 * The next submission starts after an idle end; a stopped or failed turn starts none.
 */
export async function deskTurnEnded(taskId: string, status: TaskStatus): Promise<void> {
  const row = await deskSubmissions.running(taskId)
  if (row !== undefined && status === 'waiting') {
    return
  }
  if (row !== undefined && status === 'idle' && (await deskSubmissions.cards(row.id)) === 0) {
    if (await deskSubmissions.nudge(row.id)) {
      const task = await requireTask(taskId)
      await audited(task, 'task.desk_nudged', row)
      try {
        await runTurn(taskId, NUDGE, { from: 'Seti' })
        return
      } catch (e) {
        process.stderr.write(`could not nudge task ${taskId} for a card: ${errorText(e)}\n`)
      }
    }
  }
  if (row !== undefined) {
    await settle(taskId, row)
  }
  if (status === 'idle') {
    await dispatchDesk(taskId)
  }
}

/** The values the person sent, checked against the stored desk's action and its fields. */
function checkedValues(definition: Parameters<typeof submissionValues>[0], input: DeskSubmissionInput) {
  const action = submissionValues(definition, input.action)
  if (action === null) {
    throw new HttpError(400, `This desk has no action ${input.action}`)
  }
  const parsed = action.schema.safeParse(input.values ?? {})
  if (!parsed.success) {
    throw new HttpError(400, describeIssues(parsed.error))
  }
  const values = parsed.data as Record<string, unknown>
  if (JSON.stringify(values).length > DESK_SUBMISSION_LIMITS.bytes) {
    throw new HttpError(413, `A submission holds at most ${String(DESK_SUBMISSION_LIMITS.bytes)} characters`)
  }
  return { action: action.action, values }
}

/**
 * Takes a person's submission for an agent whose desk is on, and starts it at once when the agent
 * is idle; otherwise it waits its turn. One waits per person, and a desk holds a few at most.
 */
export async function submitDesk(taskId: string, input: DeskSubmissionInput): Promise<DeskSubmissionAccepted> {
  const person = personOf()
  const task = await requireTask(taskId)
  const { desk, enabled } = await getDesk(task.id)
  if (desk === null || !enabled) {
    throw new HttpError(409, 'This desk is off')
  }
  const { action, values } = checkedValues(desk.definition, input)
  const entry = { person, action: action.id, values, at: now() }
  const added = await deskSubmissions.add(task.id, entry, refusalOf)
  if ('refused' in added) {
    throw refused(added.refused)
  }
  const { id } = added
  await audit.record({
    actor: 'user',
    kind: 'task.desk_submitted',
    subject_type: 'task',
    subject_id: task.id,
    summary: `${person} used the desk of task "${task.title}": ${action.label}`,
    detail: {
      title: task.title,
      submission: id,
      action: action.id,
      person,
      lengths: Object.entries(values)
        .map(([field, value]) => `${field}:${String(JSON.stringify(value).length)}`)
        .join(', '),
    },
  })
  await dispatchDesk(task.id)
  return { id, ahead: await deskSubmissions.ahead(task.id, id) }
}
