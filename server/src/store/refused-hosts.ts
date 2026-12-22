import type { RefusedReason } from '@seti/shared'
import { sql } from '../db.js'

/** The transcript lines that name a host the sandbox refused, one per task and host. */
export const refusedHostLines = {
  /**
   * The task's line for the host and port, or for the host on any port when none is given, with
   * the refusals it counts; undefined before the first. A line without a port is port 443.
   */
  find: async (
    taskId: string,
    host: string,
    port?: number,
    reason: RefusedReason = 'allowlist',
  ): Promise<{ id: number; count: number } | undefined> => {
    const rows = await sql<{ id: number; count: string | null }[]>`SELECT id,
        payload::json ->> 'refused_count' AS count
      FROM task_message
      WHERE task_id = ${taskId} AND kind = 'seti' AND (payload::json ->> 'refused_host') = ${host}
        AND (${port ?? null}::int IS NULL
          OR COALESCE((payload::json ->> 'refused_port')::int, 443) = ${port ?? null}::int)
        AND COALESCE(payload::json ->> 'refused_reason', 'allowlist') = ${reason}
      ORDER BY id LIMIT 1`
    const row = rows.at(0)
    return row === undefined ? undefined : { id: row.id, count: Number(row.count ?? 1) }
  },
  /** Every host and port the transcript names as refused, with its count and why, oldest first. */
  list: async (taskId: string): Promise<{ host: string; port: number; count: number; reason: RefusedReason }[]> =>
    (
      await sql<{ host: string; port: number | null; count: string | null; reason: string | null }[]>`SELECT
          payload::json ->> 'refused_host' AS host, (payload::json ->> 'refused_port')::int AS port,
          payload::json ->> 'refused_count' AS count, payload::json ->> 'refused_reason' AS reason
        FROM task_message
        WHERE task_id = ${taskId} AND kind = 'seti' AND (payload::json ->> 'refused_host') IS NOT NULL
        ORDER BY id`
    ).map((row) => ({
      host: row.host,
      port: row.port ?? 443,
      count: Number(row.count ?? 1),
      reason: row.reason === 'machine' ? 'machine' : 'allowlist',
    })),
  /** How many refused hosts the task's transcript names. */
  hosts: async (taskId: string): Promise<number> => {
    const rows = await sql<{ n: string }[]>`SELECT count(*) AS n FROM task_message
      WHERE task_id = ${taskId} AND kind = 'seti' AND (payload::json ->> 'refused_host') IS NOT NULL`
    return Number(rows.at(0)?.n ?? 0)
  },
  /** Sets the refusals a line counts. */
  count: async (taskId: string, id: number, count: number): Promise<void> => {
    await sql`UPDATE task_message
      SET payload = jsonb_set(payload::jsonb, '{refused_count}', to_jsonb(${count}::int))::text
      WHERE task_id = ${taskId} AND id = ${id}`
  },
}
