import type { DeskDefinition } from '@seti/shared'
import { sql } from '../db.js'

/** An agent's desk as stored; `definition` is parsed by the caller. */
export interface DeskRow {
  task_id: string
  definition: unknown
  revision: number
  updated_at: string
}

/** One desk per agent, saved whole, each save one revision past the last. */
export const desks = {
  get: async (taskId: string): Promise<DeskRow | undefined> =>
    (await sql<DeskRow[]>`SELECT * FROM task_desk WHERE task_id = ${taskId}`).at(0),
  /** Saves over revision `expected`, or a new desk when null; null when another save came first. */
  save: async (taskId: string, definition: DeskDefinition, expected: number | null, at: string) => {
    const value = JSON.stringify(definition)
    const rows =
      expected === null
        ? await sql<{ revision: number }[]>`INSERT INTO task_desk (task_id, definition, revision, updated_at)
            VALUES (${taskId}, ${value}::text::jsonb, 1, ${at})
            ON CONFLICT (task_id) DO NOTHING RETURNING revision`
        : await sql<{ revision: number }[]>`UPDATE task_desk
            SET definition = ${value}::text::jsonb, revision = revision + 1, updated_at = ${at}
            WHERE task_id = ${taskId} AND revision = ${expected} RETURNING revision`
    return rows.at(0)?.revision ?? null
  },
  remove: async (taskId: string): Promise<boolean> =>
    (await sql`DELETE FROM task_desk WHERE task_id = ${taskId} RETURNING task_id`).length > 0,
}
