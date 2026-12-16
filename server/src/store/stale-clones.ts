import { sql, transaction } from '../db.js'

/** A clone its agent keeps a week or more: its path in the agent's root and why it stays. */
export interface StaleCloneRow {
  path: string
  kept: string
  born_ms: number
}

/** An agent's stale clones, oldest first, up to the limit asked, and how many there are. */
export interface StaleList {
  rows: StaleCloneRow[]
  total: number
}

interface ListedRow {
  task_id: string
  path: string
  kept: string
  born_ms: string | number
  total: string | number
}

const toRow = (row: ListedRow): StaleCloneRow => ({ path: row.path, kept: row.kept, born_ms: Number(row.born_ms) })

/** The clones each agent alone can clear, as the last sweep that judged all its folders found. */
export const staleClones = {
  replace: async (taskId: string, night: string, rows: readonly StaleCloneRow[]): Promise<void> => {
    await transaction(async (tx) => {
      await tx`DELETE FROM stale_clone WHERE task_id = ${taskId}`
      for (const row of rows) {
        await tx`INSERT INTO stale_clone (task_id, path, kept, born_ms, night)
          VALUES (${taskId}, ${row.path}, ${row.kept}, ${row.born_ms}, ${night})
          ON CONFLICT (task_id, path) DO NOTHING`
      }
    })
  },
  /** Each agent's oldest `limit` stale clones and its count, by agent id. */
  byTask: async (limit: number, taskId: string | null = null): Promise<Map<string, StaleList>> => {
    const rows = await sql<ListedRow[]>`SELECT task_id, path, kept, born_ms, total FROM (
        SELECT task_id, path, kept, born_ms, COUNT(*) OVER (PARTITION BY task_id) AS total,
          ROW_NUMBER() OVER (PARTITION BY task_id ORDER BY born_ms, path) AS n
        FROM stale_clone WHERE ${taskId === null ? sql`true` : sql`task_id = ${taskId}`}
      ) listed WHERE n <= ${limit} ORDER BY task_id, n`
    const lists = new Map<string, StaleList>()
    for (const row of rows) {
      const list = lists.get(row.task_id) ?? { rows: [], total: Number(row.total) }
      list.rows.push(toRow(row))
      lists.set(row.task_id, list)
    }
    return lists
  },
}
