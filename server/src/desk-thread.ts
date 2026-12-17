import {
  deskDefinition,
  type DeskDefinition,
  type DeskListing,
  type DeskThread,
  type DeskThreadSubmission,
} from '@seti/shared'
import { actionLabel, labelOf } from './desk-submission-frame.js'
import { getDesk } from './desks.js'
import { HttpError } from './http.js'
import { isRunning } from './session-mirror.js'
import { deskCards } from './store/desk-cards.js'
import { deskSubmissions, type DeskSubmissionRow } from './store/desk-submissions.js'
import { desks } from './store/desks.js'
import { requireTask } from './tasks.js'

/** How many cards and submissions the desk shows; older ones stay in the agent's chat. */
const SHOWN_CARDS = 200
const SHOWN_SUBMISSIONS = 100

/** The desks that are on, of agents that are not archived, with the line each shows first. */
export async function listDesks(): Promise<{ desks: DeskListing[] }> {
  const rows = await desks.listOn()
  return {
    desks: rows.flatMap((row) => {
      const parsed = deskDefinition.safeParse(row.definition)
      return parsed.success
        ? [{ task_id: row.task_id, title: row.title, color: row.color, intro: parsed.data.intro }]
        : []
    }),
  }
}

const valueText = (value: unknown) => (Array.isArray(value) ? value.map(String).join(', ') : String(value))

function submissionOf(row: DeskSubmissionRow, definition: DeskDefinition): DeskThreadSubmission {
  const submitted = (typeof row.submitted === 'object' && row.submitted !== null ? row.submitted : {}) as Record<
    string,
    unknown
  >
  return {
    id: row.id,
    person: row.person,
    action: definition.actions.find((entry) => entry.id === row.action)?.label ?? actionLabel(row.action),
    values: Object.entries(submitted).map(([id, value]) => ({
      label: labelOf(definition, id),
      value: valueText(value),
    })),
    state: row.state,
    created_at: row.created_at,
  }
}

/** The desk as people use it: its form, and the cards and submissions everyone who uses it sees. */
export async function getThread(taskId: string): Promise<DeskThread> {
  const task = await requireTask(taskId)
  const { desk, enabled } = await getDesk(task.id)
  if (desk === null || !enabled) {
    throw new HttpError(409, 'This desk is off')
  }
  const { definition } = desk
  const running = await deskSubmissions.running(task.id)
  return {
    task_id: task.id,
    title: task.title,
    color: task.color,
    intro: definition.intro,
    actions: definition.actions,
    fields: definition.fields,
    cards: await deskCards.recent(task.id, SHOWN_CARDS),
    submissions: (await deskSubmissions.recent(task.id, SHOWN_SUBMISSIONS)).map((row) => submissionOf(row, definition)),
    working: running !== undefined && isRunning(task.id),
  }
}
