import { sql } from '../db.js'

/** A Claude Code row that starts tool calls, cut to the calls and the inputs the scan reads. */
export interface ToolCallRow {
  id: number
  created_at: string
  /** A Claude message as JSON text holding only its tool_use blocks, each with those inputs. */
  calls: string
}

/**
 * The transcript rows that start tool calls, cut in the database to each call's name and the
 * inputs that name a command, a path or an address, so no file a call wrote, no edit and no
 * tool result is loaded.
 */
export const toolCallRows = {
  /** The first `limit` of the task's Claude Code call rows after `afterId`, at or after `since`. */
  after: async (taskId: string, afterId: number, since: string, limit: number): Promise<ToolCallRow[]> =>
    sql<ToolCallRow[]>`SELECT m.id, m.created_at, jsonb_build_object('type', 'assistant', 'message',
        jsonb_build_object('role', 'assistant', 'content', COALESCE((
          SELECT jsonb_agg(jsonb_build_object('type', 'tool_use', 'id', b -> 'id', 'name', b -> 'name',
            'input', jsonb_strip_nulls(jsonb_build_object(
              'command', b -> 'input' -> 'command', 'file_path', b -> 'input' -> 'file_path',
              'notebook_path', b -> 'input' -> 'notebook_path', 'path', b -> 'input' -> 'path',
              'pattern', b -> 'input' -> 'pattern', 'url', b -> 'input' -> 'url'))))
          FROM jsonb_array_elements(CASE WHEN jsonb_typeof(m.payload::jsonb -> 'message' -> 'content') = 'array'
            THEN m.payload::jsonb -> 'message' -> 'content' ELSE '[]'::jsonb END) AS b
          WHERE b ->> 'type' = 'tool_use'), '[]'::jsonb)))::text AS calls
      FROM task_message m
      WHERE m.task_id = ${taskId} AND m.id > ${afterId} AND m.created_at >= ${since} AND m.kind = 'sdk'
        AND COALESCE(m.runtime, 'claude') = 'claude' AND strpos(m.payload, '"tool_use"') > 0
        AND m.payload IS JSON OBJECT
      ORDER BY m.id LIMIT ${limit}`,
}
