import { sql, transaction } from '../db.js'

/** One submission as stored; `submitted` holds the values the person sent, parsed by the caller. */
export interface DeskSubmissionRow {
  id: number
  task_id: string
  person: string
  action: string
  submitted: unknown
  state: 'waiting' | 'running' | 'answered' | 'unanswered'
  nudged: boolean
  created_at: string
}

interface NewSubmission {
  person: string
  action: string
  values: Record<string, unknown>
  at: string
}

/** What people sent through each agent's desk, served one turn each in the order it came. */
export const deskSubmissions = {
  /**
   * Adds a waiting submission while the desk holds fewer than `most` and the person has none
   * waiting; undefined otherwise. A lock per agent keeps two sends at once from both passing.
   */
  add: async (taskId: string, entry: NewSubmission, most: number): Promise<number | undefined> =>
    transaction(async (tx) => {
      const lock = `desk-submission:${taskId}`
      await tx`SELECT pg_advisory_xact_lock(hashtext(${lock}))`
      const [row] = await tx<{ id: number }[]>`INSERT INTO desk_submission
          (task_id, person, action, submitted, state, created_at)
        SELECT ${taskId}, ${entry.person}, ${entry.action}, ${JSON.stringify(entry.values)}::text::jsonb,
          'waiting', ${entry.at}
        WHERE (SELECT count(*) FROM desk_submission WHERE task_id = ${taskId} AND state = 'waiting') < ${most}
          AND NOT EXISTS (SELECT 1 FROM desk_submission
            WHERE task_id = ${taskId} AND state = 'waiting' AND person = ${entry.person})
        RETURNING id`
      return row?.id
    }),
  waitingFor: async (taskId: string, person: string): Promise<boolean> =>
    (
      await sql`SELECT 1 FROM desk_submission WHERE task_id = ${taskId} AND state = 'waiting'
        AND person = ${person}`
    ).length > 0,
  /** Those waiting before this one. */
  ahead: async (taskId: string, id: number): Promise<number> => {
    const [row] = await sql<{ count: number }[]>`SELECT count(*)::int AS count FROM desk_submission
      WHERE task_id = ${taskId} AND id <> ${id} AND (state = 'running' OR (state = 'waiting' AND id < ${id}))`
    return row?.count ?? 0
  },
  running: async (taskId: string): Promise<DeskSubmissionRow | undefined> =>
    (
      await sql<DeskSubmissionRow[]>`SELECT * FROM desk_submission
        WHERE task_id = ${taskId} AND state = 'running'`
    ).at(0),
  /** Marks the oldest waiting submission running, unless one already runs; one statement. */
  startNext: async (taskId: string, at: string): Promise<DeskSubmissionRow | undefined> =>
    (
      await sql<DeskSubmissionRow[]>`UPDATE desk_submission SET state = 'running', started_at = ${at}
        WHERE id = (SELECT id FROM desk_submission WHERE task_id = ${taskId} AND state = 'waiting'
          ORDER BY id LIMIT 1)
        AND NOT EXISTS (SELECT 1 FROM desk_submission WHERE task_id = ${taskId} AND state = 'running')
        RETURNING *`
    ).at(0),
  /** Puts a running submission back first in line, as when its turn could not start. */
  unstart: async (id: number): Promise<void> => {
    await sql`UPDATE desk_submission SET state = 'waiting', started_at = NULL WHERE id = ${id} AND state = 'running'`
  },
  nudge: async (id: number): Promise<boolean> =>
    (await sql`UPDATE desk_submission SET nudged = true WHERE id = ${id} AND NOT nudged RETURNING id`).length > 0,
  finish: async (id: number, state: 'answered' | 'unanswered', at: string): Promise<void> => {
    await sql`UPDATE desk_submission SET state = ${state}, ended_at = ${at} WHERE id = ${id} AND state = 'running'`
  },
  /** The cards a submission's turns showed. */
  cards: async (id: number): Promise<number> => {
    const [row] = await sql<{ count: number }[]>`SELECT count(*)::int AS count FROM desk_card
      WHERE submission_id = ${id}`
    return row?.count ?? 0
  },
}
