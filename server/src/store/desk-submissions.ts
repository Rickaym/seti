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

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS

/** What the agent's desk holds when a submission comes: waiting ones, and those of the windows. */
export interface SubmissionCounts {
  waiting: number
  mine: number
  person_hour: number
  person_hour_first: string | null
  desk_hour: number
  desk_hour_first: string | null
  desk_day: number
  desk_day_first: string | null
}

interface NewSubmission {
  /** The card this answers, which takes one answer. */
  card?: number
  person: string
  action: string
  values: Record<string, unknown>
  at: string
}

/** What people sent through each agent's desk, served one turn each in the order it came. */
export const deskSubmissions = {
  /**
   * Adds a waiting submission unless `refuse` finds a reason in what the agent's desk holds now;
   * a lock per agent keeps two sends at once from both passing.
   */
  add: async <R>(
    taskId: string,
    entry: NewSubmission,
    refuse: (counts: SubmissionCounts) => R | null,
  ): Promise<{ id: number } | { refused: R } | { answered: true }> =>
    transaction(async (tx) => {
      const lock = `desk-submission:${taskId}`
      await tx`SELECT pg_advisory_xact_lock(hashtext(${lock}))`
      if (entry.card !== undefined) {
        const [card] = await tx<{ answered_by: number | null }[]>`SELECT answered_by FROM desk_card
          WHERE task_id = ${taskId} AND id = ${entry.card}`
        if (card?.answered_by !== null) {
          return { answered: true as const }
        }
      }
      const at = Date.parse(entry.at)
      const hour = new Date(at - HOUR_MS).toISOString()
      const day = new Date(at - DAY_MS).toISOString()
      const [counts] = await tx<SubmissionCounts[]>`SELECT
          count(*) FILTER (WHERE state = 'waiting')::int AS waiting,
          count(*) FILTER (WHERE state = 'waiting' AND person = ${entry.person})::int AS mine,
          count(*) FILTER (WHERE person = ${entry.person} AND created_at >= ${hour})::int AS person_hour,
          min(created_at) FILTER (WHERE person = ${entry.person} AND created_at >= ${hour}) AS person_hour_first,
          count(*) FILTER (WHERE created_at >= ${hour})::int AS desk_hour,
          min(created_at) FILTER (WHERE created_at >= ${hour}) AS desk_hour_first,
          count(*) FILTER (WHERE created_at >= ${day})::int AS desk_day,
          min(created_at) FILTER (WHERE created_at >= ${day}) AS desk_day_first
        FROM desk_submission WHERE task_id = ${taskId}`
      const refused = counts === undefined ? null : refuse(counts)
      if (refused !== null) {
        return { refused }
      }
      const [row] = await tx<{ id: number }[]>`INSERT INTO desk_submission
          (task_id, person, action, submitted, state, created_at)
        VALUES (${taskId}, ${entry.person}, ${entry.action}, ${JSON.stringify(entry.values)}::text::jsonb,
          'waiting', ${entry.at})
        RETURNING id`
      const id = row?.id ?? 0
      if (entry.card !== undefined) {
        await tx`UPDATE desk_card SET answered_by = ${id} WHERE task_id = ${taskId} AND id = ${entry.card}`
      }
      return { id }
    }),
  /** Ends every waiting submission of the agent, or those sent before `before`; their ids. */
  closeWaiting: async (taskId: string, at: string, before?: string): Promise<number[]> =>
    (
      await sql<{ id: number }[]>`UPDATE desk_submission SET state = 'unanswered', ended_at = ${at}
        WHERE task_id = ${taskId} AND state = 'waiting'
          AND (${before ?? null}::text IS NULL OR created_at < ${before ?? null})
        RETURNING id`
    ).map((row) => row.id),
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
  /** The agent's newest submissions, oldest first, as the desk shows them. */
  recent: async (taskId: string, limit: number): Promise<DeskSubmissionRow[]> =>
    (
      await sql<DeskSubmissionRow[]>`SELECT * FROM desk_submission WHERE task_id = ${taskId}
        ORDER BY id DESC LIMIT ${limit}`
    ).toReversed(),
  personOf: async (id: number): Promise<string | undefined> =>
    (await sql<{ person: string }[]>`SELECT person FROM desk_submission WHERE id = ${id}`).at(0)?.person,
}
