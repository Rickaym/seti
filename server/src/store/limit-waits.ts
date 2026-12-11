import type { LimitKind } from '@seti/shared'
import { sql } from '../db.js'

/** An agent's wait on a usage limit as stored; `continued_at` is set while a continue runs. */
export interface LimitWaitRow {
  task_id: string
  kind: LimitKind
  resets_at: string | null
  continue_at: string
  reason: string
  continues: number
  since: string
  continued_at: string | null
}

export type NewLimitWait = Omit<LimitWaitRow, 'continued_at'>

export const limitWaits = {
  of: async (taskId: string): Promise<LimitWaitRow | undefined> =>
    (await sql<LimitWaitRow[]>`SELECT * FROM limit_wait WHERE task_id = ${taskId}`).at(0),
  /** Starts the agent's wait, or replaces the one it had, which an automatic continue ran. */
  wait: async (row: NewLimitWait): Promise<void> => {
    await sql`INSERT INTO limit_wait (task_id, kind, resets_at, continue_at, reason, continues, since)
      VALUES (${row.task_id}, ${row.kind}, ${row.resets_at}, ${row.continue_at}, ${row.reason}, ${row.continues},
        ${row.since})
      ON CONFLICT (task_id) DO UPDATE SET kind = excluded.kind, resets_at = excluded.resets_at,
        continue_at = excluded.continue_at, reason = excluded.reason, continues = excluded.continues,
        since = excluded.since, continued_at = NULL`
  },
  /**
   * The waiting agents due by `at`, the longest waiting first, leaving out archived ones and those
   * whose status moved on without the wait being cleared.
   */
  due: async (at: string, limit: number): Promise<LimitWaitRow[]> =>
    sql<LimitWaitRow[]>`SELECT l.* FROM limit_wait l JOIN task t ON t.id = l.task_id
      WHERE l.continued_at IS NULL AND l.continue_at <= ${at} AND t.status = 'waiting' AND t.archived_at IS NULL
      ORDER BY l.since, l.task_id LIMIT ${limit}`,
  /** Marks the automatic continue that starts now and counts it; false when the wait is gone. */
  markContinued: async (taskId: string, at: string): Promise<boolean> =>
    (
      await sql`UPDATE limit_wait SET continued_at = ${at}, continues = continues + 1
        WHERE task_id = ${taskId} AND continued_at IS NULL RETURNING task_id`
    ).length > 0,
  /** Forgets the wait; true when there was one. */
  clear: async (taskId: string): Promise<boolean> =>
    (await sql`DELETE FROM limit_wait WHERE task_id = ${taskId} RETURNING task_id`).length > 0,
}
