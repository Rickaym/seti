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
}

/** One desk per agent, saved whole, each save one revision past the last. */
export const desks = {
  get: async (taskId: string): Promise<DeskRow | undefined> =>
    (await sql<DeskRow[]>`SELECT * FROM task_desk WHERE task_id = ${taskId}`).at(0),
  /** Saves over revision `expected`, or a new desk when null; null when another save came first. */
  save: async (taskId: string, { definition, expected, by, at }: DeskSave) => {
    const value = JSON.stringify(definition)
    const rows =
      expected === null
        ? await sql<
            { revision: number }[]
          >`INSERT INTO task_desk (task_id, definition, revision, updated_by, updated_at)
            VALUES (${taskId}, ${value}::text::jsonb, 1, ${by}, ${at})
            ON CONFLICT (task_id) DO NOTHING RETURNING revision`
        : await sql<{ revision: number }[]>`UPDATE task_desk
            SET definition = ${value}::text::jsonb, revision = revision + 1, updated_by = ${by}, updated_at = ${at}
            WHERE task_id = ${taskId} AND revision = ${expected} RETURNING revision`
    return rows.at(0)?.revision ?? null
  },
  /** Removes the desk and the cards it showed. */
  remove: async (taskId: string): Promise<boolean> => {
    await sql`DELETE FROM desk_card WHERE task_id = ${taskId}`
    return (await sql`DELETE FROM task_desk WHERE task_id = ${taskId} RETURNING task_id`).length > 0
  },
  /** Turns the desk on or off; false when the agent has no desk. */
  setEnabled: async (taskId: string, enabled: boolean): Promise<boolean> =>
    (await sql`UPDATE task_desk SET enabled = ${enabled} WHERE task_id = ${taskId} RETURNING task_id`).length > 0,
  /** Whether people use the agent through its desk now. */
  isOn: async (taskId: string): Promise<boolean> =>
    (await sql<{ on: boolean }[]>`SELECT enabled AS on FROM task_desk WHERE task_id = ${taskId}`).at(0)?.on === true,
}
