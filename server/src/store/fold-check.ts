import { sql } from '../db.js'

/** What decides whether a fold saved earlier still matches the task's stored messages. */
export interface FoldCheck {
  /** The task's messages up to the saved fold's last one. */
  rows: number
  /** Its messages after that one. */
  newer: number
  /** The sweep that redacts older messages again is under way, so any of them may still change. */
  sweeping: boolean
}

/** Checks the task's messages against a fold that ends at `lastId`; the index alone answers. */
export async function foldCheck(taskId: string, lastId: number): Promise<FoldCheck> {
  const [found] = await sql<FoldCheck[]>`SELECT
      (SELECT count(*)::int FROM task_message WHERE task_id = ${taskId} AND id <= ${lastId}) AS rows,
      (SELECT count(*)::int FROM task_message WHERE task_id = ${taskId} AND id > ${lastId}) AS newer,
      EXISTS (SELECT 1 FROM scrub_backfill WHERE target = 'task_message' AND below IS NOT NULL) AS sweeping`
  return found ?? { rows: 0, newer: 0, sweeping: true }
}
