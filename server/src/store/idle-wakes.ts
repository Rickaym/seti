import { rowFilter, sql } from '../db.js'
import type { StoredPayload } from '../stored-rows.js'

/** The last prompt that reached the agent, as far as the count of idle wakes goes. */
interface LastPrompt {
  id: number
  /** Its `idle_streak`; null for a prompt that was no wake of its own. */
  streak: number | null
}

export const idleWakes = {
  lastPrompt: async (taskId: string): Promise<LastPrompt | undefined> => {
    const [row] = await sql<LastPrompt[]>`SELECT id, (payload::json ->> 'idle_streak')::int AS streak
      FROM task_message
      WHERE task_id = ${taskId} AND kind = 'prompt' AND COALESCE(payload::json ->> 'queued', '') <> 'removed'
      ORDER BY id DESC LIMIT 1`
    return row
  },
  /** The first `limit` rows after `afterId` that hold the agent's output or end a turn. */
  turnRows: async (taskId: string, afterId: number, limit: number): Promise<StoredPayload[]> =>
    sql<StoredPayload[]>`SELECT payload, COALESCE(runtime, 'claude') AS runtime FROM task_message
      WHERE task_id = ${taskId} AND id > ${afterId} AND kind = 'sdk' AND (${rowFilter.agentRow} OR ${rowFilter.turnEnd})
      ORDER BY id LIMIT ${limit}`,
}
