import type { DeskDefinition } from '@seti/shared'
import { sql } from '../db.js'

/** An agent's desk as stored; `definition` is parsed by the caller. */
export interface DeskRow {
  task_id: string
  definition: unknown
  revision: number
  updated_at: string
  /** `user`, `ea` or `agent:<id>`. */
  updated_by: string
  enabled: boolean
}

/** A save: the whole desk, the revision it replaces (null for none), who saves it and when. */
interface DeskSave {
  definition: DeskDefinition
  expected: number | null
  by: string
  at: string
  /** Whether an on desk stays on; only the user's own save keeps it on. */
  keepOn: boolean
}

/** One desk per agent, saved whole, each save one revision past the last. */
export const desks = {
  get: async (taskId: string): Promise<DeskRow | undefined> =>
    (await sql<DeskRow[]>`SELECT * FROM task_desk WHERE task_id = ${taskId}`).at(0),
  /** Saves over revision `expected`, or a new desk when null; null when another save came first. */
  save: async (taskId: string, { definition, expected, by, at, keepOn }: DeskSave) => {
    const value = JSON.stringify(definition)
    const rows =
      expected === null
        ? await sql<
            { revision: number; was_on: boolean }[]
          >`INSERT INTO task_desk (task_id, definition, revision, updated_by, updated_at)
            VALUES (${taskId}, ${value}::text::jsonb, 1, ${by}, ${at})
            ON CONFLICT (task_id) DO NOTHING RETURNING revision, false AS was_on`
        : await sql<{ revision: number; was_on: boolean }[]>`UPDATE task_desk d
            SET definition = ${value}::text::jsonb, revision = d.revision + 1, updated_by = ${by},
              updated_at = ${at}, enabled = d.enabled AND ${keepOn}
            FROM (SELECT enabled FROM task_desk WHERE task_id = ${taskId}) prior
            WHERE d.task_id = ${taskId} AND d.revision = ${expected}
            RETURNING d.revision, prior.enabled AS was_on`
    const row = rows.at(0)
    return row === undefined ? null : { revision: row.revision, turnedOff: row.was_on && !keepOn }
  },
  /** Removes the desk, the cards it showed and what people sent through it. */
  remove: async (taskId: string): Promise<boolean> => {
    await sql`DELETE FROM desk_card WHERE task_id = ${taskId}`
    await sql`DELETE FROM desk_submission WHERE task_id = ${taskId}`
    return (await sql`DELETE FROM task_desk WHERE task_id = ${taskId} RETURNING task_id`).length > 0
  },
  /** Turns the desk on or off; false when the agent has no desk. */
  setEnabled: async (taskId: string, enabled: boolean): Promise<boolean> =>
    (await sql`UPDATE task_desk SET enabled = ${enabled} WHERE task_id = ${taskId} RETURNING task_id`).length > 0,
  /**
   * Counts one show_card call in the turn the agent is in, which its latest prompt started, and
   * returns the count; one statement, so calls made at once each get their own number.
   */
  countCall: async (taskId: string): Promise<number> => {
    const [row] = await sql<{ calls: number }[]>`UPDATE task_desk d SET
        turn_calls = CASE WHEN d.turn_mark IS NOT DISTINCT FROM m.mark THEN d.turn_calls + 1 ELSE 1 END,
        turn_mark = m.mark
      FROM (SELECT max(created_at) AS mark FROM task_message WHERE task_id = ${taskId} AND kind = 'prompt') m
      WHERE d.task_id = ${taskId} RETURNING d.turn_calls AS calls`
    return row?.calls ?? Number.POSITIVE_INFINITY
  },
  enabledIds: async () =>
    new Set((await sql<{ task_id: string }[]>`SELECT task_id FROM task_desk WHERE enabled`).map((row) => row.task_id)),
  /** Whether people use the agent through its desk now. */
  isOn: async (taskId: string): Promise<boolean> =>
    (await sql<{ on: boolean }[]>`SELECT enabled AS on FROM task_desk WHERE task_id = ${taskId}`).at(0)?.on === true,
  /** The desks that are on, of agents that are not archived, by title. */
  listOn: async (): Promise<{ task_id: string; title: string; color: string | null; definition: unknown }[]> =>
    sql`SELECT d.task_id, t.title, t.color, d.definition FROM task_desk d JOIN task t ON t.id = d.task_id
      WHERE d.enabled AND t.archived_at IS NULL ORDER BY lower(t.title)`,
}
