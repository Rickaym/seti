import type { MessageRow } from '@seti/shared'
import { sql, toMessage, type MessageRecord } from '../db.js'

/** The transcript rows that start tool calls; tool results, which hold what calls read, stay out. */
export const toolCallRows = {
  /** The first `limit` of the task's call rows after `afterId`, written at or after `since`. */
  after: async (taskId: string, afterId: number, since: string, limit: number): Promise<MessageRow[]> =>
    (
      await sql<MessageRecord[]>`SELECT * FROM task_message
        WHERE task_id = ${taskId} AND id > ${afterId} AND created_at >= ${since}
          AND ((kind = 'sdk' AND strpos(payload, '"tool_use"') > 0)
            OR (kind = 'events' AND strpos(payload, '"tool.started"') > 0))
        ORDER BY id LIMIT ${limit}`
    ).map(toMessage),
}
