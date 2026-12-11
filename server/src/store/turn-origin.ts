import type { TurnOrigin } from '@seti/shared'
import { sql } from '../db.js'

/** A prompt of the turn that is ending, as far as who wrote it goes. */
interface TurnPrompt {
  auto: boolean
  from: string | undefined
  retry: boolean
}

export const turnOrigins = {
  /**
   * The prompts written since the agent's previous turn ended, oldest first: the one that started
   * the turn that is ending and those that joined it, less those taken back from the queue.
   */
  prompts: async (taskId: string): Promise<TurnPrompt[]> =>
    (
      await sql<{ auto: boolean; author: string | null; retry: boolean }[]>`
        SELECT COALESCE(m.payload::json ->> 'auto', 'false') = 'true' AS auto, m.payload::json ->> 'from' AS author,
          COALESCE(m.payload::json ->> 'retry', 'false') = 'true' AS retry
        FROM task_message m JOIN task t ON t.id = m.task_id
        WHERE m.task_id = ${taskId} AND m.kind = 'prompt' AND m.created_at > COALESCE(t.turn_ended_at, '')
          AND COALESCE(m.payload::json ->> 'queued', '') <> 'removed'
        ORDER BY m.id`
    ).map((row) => ({ auto: row.auto, from: row.author ?? undefined, retry: row.retry })),
  /** Records who the turn that is ending was for, before its end is recorded and announced. */
  record: async (taskId: string, origin: TurnOrigin): Promise<void> => {
    await sql`UPDATE task SET turn_origin = ${origin} WHERE id = ${taskId}`
  },
}
