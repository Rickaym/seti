import type { RootFolder } from '@seti/shared'
import { sql } from '../db.js'

/** An agent root's last walk kept across restarts, with when it was kept and how long it stands. */
export interface StoredRoot {
  root: string
  bytes: number
  files: number
  capped: boolean
  measured_at: string | null
  rebuildable_bytes: number
  biggest: RootFolder[]
  at_ms: number
  ttl_ms: number
}

/** Agent roots' sizes kept across restarts. */
export const rootSizes = {
  all: async (): Promise<StoredRoot[]> =>
    sql<StoredRoot[]>`SELECT root, bytes, files, capped, measured_at, rebuildable_bytes, biggest, at_ms, ttl_ms
      FROM root_sizes`,
  save: async (row: StoredRoot): Promise<void> => {
    await sql`INSERT INTO root_sizes (root, bytes, files, capped, measured_at, rebuildable_bytes, biggest, at_ms, ttl_ms)
      VALUES (${row.root}, ${row.bytes}, ${row.files}, ${row.capped}, ${row.measured_at}, ${row.rebuildable_bytes},
        ${sql.json(row.biggest.map((folder) => ({ ...folder })))}, ${row.at_ms}, ${row.ttl_ms})
      ON CONFLICT (root) DO UPDATE SET bytes = excluded.bytes, files = excluded.files, capped = excluded.capped,
        measured_at = excluded.measured_at, rebuildable_bytes = excluded.rebuildable_bytes,
        biggest = excluded.biggest, at_ms = excluded.at_ms, ttl_ms = excluded.ttl_ms`
  },
  /** Whether the agent was sent a message after `since`, so a line due then was given already. */
  promptedSince: async (taskId: string, since: string): Promise<boolean> => {
    const [row] = await sql<{ found: boolean }[]>`SELECT EXISTS (SELECT 1 FROM task_message
      WHERE task_id = ${taskId} AND kind = 'prompt' AND created_at > ${since}) AS found`
    return row?.found === true
  },
}
