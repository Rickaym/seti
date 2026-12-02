import { sql } from '../db.js'

/** One agent's claim on a folder of the work root, tied to that folder's birth time. */
export interface FolderClaim {
  dir: string
  task_id: string
  born_ms: number
}

/** Which agents made or first worked in folders of the work root while they were new. */
export const folderClaims = {
  add: async (claim: FolderClaim, at: string): Promise<boolean> => {
    const rows = await sql`INSERT INTO work_folder_claim (dir, task_id, born_ms, seen_at)
      VALUES (${claim.dir}, ${claim.task_id}, ${claim.born_ms}, ${at})
      ON CONFLICT (dir, task_id) DO UPDATE SET born_ms = excluded.born_ms, seen_at = excluded.seen_at
      WHERE work_folder_claim.born_ms <> excluded.born_ms RETURNING dir`
    return rows.length > 0
  },
  all: async (): Promise<FolderClaim[]> =>
    sql<FolderClaim[]>`SELECT dir, task_id, born_ms FROM work_folder_claim ORDER BY dir, seen_at, task_id`,
  claimed: async (dir: string): Promise<boolean> =>
    (await sql`SELECT 1 FROM work_folder_claim WHERE dir = ${dir} LIMIT 1`).length > 0,
  forget: async (dir: string): Promise<void> => {
    await sql`DELETE FROM work_folder_claim WHERE dir = ${dir}`
  },
}
