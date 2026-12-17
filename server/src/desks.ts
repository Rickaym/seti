import { deskDefinition, type AgentDesk, type Desk, type DeskAuthor, type DeskInput } from '@seti/shared'
import { currentRequestSource } from './access.js'
import { audit } from './audit.js'
import { now, tasks } from './db.js'
import { closeWaiting } from './desk-waiting.js'
import { refuseAtSelf, refuseDelegates, refuseMod } from './ea-guard.js'
import { HttpError } from './http.js'
import { noteSetting } from './setting-notes.js'
import { desks, type DeskRow } from './store/desks.js'
import { requireTask } from './tasks.js'

const AGENT_PREFIX = 'agent:'

/** Who is saving now, as stored: the EA, an agent by its id, else the user. */
function writer(): string {
  const source = currentRequestSource()
  if (source?.via === 'ea') {
    return 'ea'
  }
  return source?.via === 'agent' ? `${AGENT_PREFIX}${source.taskId}` : 'user'
}

async function authorOf(stored: string): Promise<DeskAuthor> {
  if (stored === 'ea') {
    return { by: 'ea' }
  }
  if (!stored.startsWith(AGENT_PREFIX)) {
    return { by: 'user' }
  }
  const id = stored.slice(AGENT_PREFIX.length)
  return { by: 'agent', agent_id: id, title: (await tasks.get(id))?.title ?? null }
}

/** The stored desk, or why this version of Seti cannot read it, never a failure. */
async function readRow(row: DeskRow): Promise<AgentDesk> {
  const parsed = deskDefinition.safeParse(row.definition)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    const where = issue === undefined ? '' : ` (${issue.path.join('.')}: ${issue.message})`
    const reason = `The stored desk no longer fits this version of Seti${where}; edit it and save it again`
    return { desk: null, unreadable: { revision: row.revision, reason }, enabled: row.enabled }
  }
  const desk: Desk = {
    definition: parsed.data,
    revision: row.revision,
    updated_at: row.updated_at,
    updated_by: await authorOf(row.updated_by),
  }
  return { desk, unreadable: null, enabled: row.enabled }
}

/** The agent's desk, null while it has none or while the stored one cannot be read. */
export async function getDesk(taskId: string): Promise<AgentDesk> {
  const task = await requireTask(taskId)
  const row = await desks.get(task.id)
  return row === undefined ? { desk: null, unreadable: null, enabled: false } : readRow(row)
}

/**
 * The user and the EA edit any agent's desk; an agent at Seti control Full edits other agents'
 * desks, never its own, since the desk bounds what it shows people; mods edit none.
 */
function refuseDeskEditor(taskId: string): void {
  refuseMod('change desks')
  refuseAtSelf("change an agent's desk")
  const source = currentRequestSource()
  if (source?.via === 'agent' && source.taskId === taskId) {
    throw new HttpError(403, 'An agent cannot change its own desk; the user changes it in your settings')
  }
}

/** Who saved a desk, as a line in the agent's chat names them. */
function saverName(author: DeskAuthor): string {
  if (author.by === 'agent') {
    return `the agent ${JSON.stringify(author.title ?? author.agent_id)}`
  }
  return author.by === 'ea' ? 'the EA' : 'the user'
}

/** A save by anyone but the user turned an on desk off; record it and say so in the agent's chat. */
async function offAfterEdit(task: { id: string; title: string }, by: string): Promise<void> {
  const who = saverName(await authorOf(by))
  await audit.record({
    actor: 'user',
    kind: 'task.desk_disabled',
    subject_type: 'task',
    subject_id: task.id,
    summary: `Turned off the desk of task "${task.title}" after ${who} edited it`,
    detail: { title: task.title, edited_by: by },
  })
  await noteSetting(task.id, 'desk', `The desk was edited by ${who} and is off until you turn it on again`)
  await closeWaiting(task, 'desk_off')
}

/**
 * Saves the agent's desk over the revision the editor read, else 409 naming the newer one. A save
 * by anyone but the user turns an on desk off, so the user decides what a live desk runs on.
 */
export async function saveDesk(taskId: string, input: DeskInput): Promise<Desk> {
  refuseDeskEditor(taskId)
  const task = await requireTask(taskId)
  const definition = deskDefinition.parse(input.definition)
  const by = writer()
  const saved = await desks.save(task.id, {
    definition,
    expected: input.revision,
    by,
    at: now(),
    keepOn: by === 'user',
  })
  if (saved === null) {
    const current = await desks.get(task.id)
    throw new HttpError(
      409,
      current === undefined
        ? 'This agent has no desk any more; start a new one'
        : `The desk changed since it was read (now revision ${String(current.revision)}); read it again first`,
    )
  }
  const { revision } = saved
  await audit.record({
    actor: 'user',
    kind: 'task.desk_saved',
    subject_type: 'task',
    subject_id: task.id,
    summary: `Saved revision ${String(revision)} of the desk of task "${task.title}"`,
    detail: {
      title: task.title,
      revision,
      actions: definition.actions.map((action) => action.id).join(', '),
      fields: definition.fields.map((field) => field.id).join(', '),
    },
  })
  if (saved.turnedOff) {
    await offAfterEdit(task, by)
  }
  const row = await desks.get(task.id)
  const stored = row === undefined ? null : (await readRow(row)).desk
  if (stored === null) {
    throw new HttpError(409, 'The desk was removed while it was saved')
  }
  return stored
}

/** Removes the agent's desk; its form and brief go with it. */
export async function removeDesk(taskId: string): Promise<void> {
  refuseDeskEditor(taskId)
  const task = await requireTask(taskId)
  if (!(await desks.remove(task.id))) {
    throw new HttpError(404, 'This agent has no desk')
  }
  await audit.record({
    actor: 'user',
    kind: 'task.desk_removed',
    subject_type: 'task',
    subject_id: task.id,
    summary: `Removed the desk of task "${task.title}"`,
    detail: { title: task.title },
  })
}

const ON_NOTE = 'Desk on from the next turn: show_card shows cards on the desk, with its brief in your instructions'
const OFF_NOTE = 'Desk off from the next turn: show_card and the desk brief go'

/**
 * Turns the agent's desk on, which only the user does, or off, which whoever may edit it does.
 * An agent with no readable desk cannot be turned on.
 */
export async function setDeskEnabled(taskId: string, enabled: boolean): Promise<AgentDesk> {
  if (enabled) {
    refuseDelegates("turn an agent's desk on")
  }
  refuseDeskEditor(taskId)
  const task = await requireTask(taskId)
  const current = await getDesk(task.id)
  if (enabled && current.desk === null) {
    throw new HttpError(409, current.unreadable?.reason ?? 'This agent has no desk to turn on; start one first')
  }
  if (current.enabled === enabled) {
    return current
  }
  if (!(await desks.setEnabled(task.id, enabled))) {
    throw new HttpError(404, 'This agent has no desk')
  }
  await audit.record({
    actor: 'user',
    kind: enabled ? 'task.desk_enabled' : 'task.desk_disabled',
    subject_type: 'task',
    subject_id: task.id,
    summary: `Turned ${enabled ? 'on' : 'off'} the desk of task "${task.title}"`,
    detail: { title: task.title },
  })
  await noteSetting(task.id, 'desk', enabled ? ON_NOTE : OFF_NOTE)
  if (!enabled) {
    await closeWaiting(task, 'desk_off')
  }
  return { ...current, enabled }
}
