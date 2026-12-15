import { sql, transaction } from '../db.js'

/** An agent's place in its workspace's folders. */
export interface FolderedAgent {
  id: string
  folder: string
}

/** The list folders agents sit in; a folder is only the path its agents name. */
export const listFolders = {
  set: async (id: string, folder: string | null): Promise<void> => {
    await sql`UPDATE task SET folder = ${folder} WHERE id = ${id}`
  },
  /** Every agent of the workspace with a folder, archived ones included. */
  inWorkspace: async (workspaceId: string): Promise<FolderedAgent[]> =>
    sql<FolderedAgent[]>`SELECT id, folder FROM task
      WHERE workspace_id = ${workspaceId} AND folder IS NOT NULL ORDER BY id`,
  /** Gives each agent its new folder in one transaction. */
  move: async (moves: readonly FolderedAgent[]): Promise<void> => {
    await transaction(async (tx) => {
      for (const { id, folder } of moves) {
        await tx`UPDATE task SET folder = ${folder} WHERE id = ${id}`
      }
    })
  },
}
