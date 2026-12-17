import { deskDefinition, type AgentDesk, type Desk, type DeskInput } from '@seti/shared'
import { currentRequestSource } from './access.js'
import { audit } from './audit.js'
import { now } from './db.js'
import { refuseAtSelf, refuseMod } from './ea-guard.js'
import { HttpError } from './http.js'
import { desks, type DeskRow } from './store/desks.js'
import { requireTask } from './tasks.js'

const deskOf = (row: DeskRow): Desk => ({
  definition: deskDefinition.parse(row.definition),
  revision: row.revision,
  updated_at: row.updated_at,
})

/** The agent's desk, or null while it has none. */
export async function getDesk(taskId: string): Promise<AgentDesk> {
  const task = await requireTask(taskId)
  const row = await desks.get(task.id)
  return { desk: row === undefined ? null : deskOf(row) }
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

/** Saves the agent's desk over the revision the editor read, else 409 naming the newer one. */
export async function saveDesk(taskId: string, input: DeskInput): Promise<Desk> {
  refuseDeskEditor(taskId)
  const task = await requireTask(taskId)
  const definition = deskDefinition.parse(input.definition)
  const revision = await desks.save(task.id, definition, input.revision, now())
  if (revision === null) {
    const current = await desks.get(task.id)
    throw new HttpError(
      409,
      current === undefined
        ? 'This agent has no desk any more; start a new one'
        : `The desk changed since it was read (now revision ${String(current.revision)}); read it again first`,
    )
  }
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
  const row = await desks.get(task.id)
  if (row === undefined) {
    throw new HttpError(409, 'The desk was removed while it was saved')
  }
  return deskOf(row)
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
