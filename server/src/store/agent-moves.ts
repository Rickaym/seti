import { agentFileRepo, type AgentFileRepo } from '@seti/shared'
import { z } from 'zod'
import { sql } from '../db.js'

/** Where an agent loaded from an agent file came from, as its context tells it. */
export interface MovedIn {
  seti_version: string
  exported_at: string
  repos: AgentFileRepo[]
}

const storedRepos = z.array(agentFileRepo)

/** Agents loaded from an agent file; agents started here have no row. */
export const agentMoves = {
  add: async (taskId: string, moved: MovedIn, at: string) => {
    await sql`INSERT INTO task_moved_in (task_id, seti_version, exported_at, repos, imported_at)
      VALUES (${taskId}, ${moved.seti_version}, ${moved.exported_at}, ${sql.json(moved.repos.map((repo) => ({ ...repo })))}, ${at})`
  },
  get: async (taskId: string): Promise<MovedIn | null> => {
    const row = (
      await sql<{ seti_version: string; exported_at: string; repos: unknown }[]>`SELECT seti_version, exported_at,
        repos FROM task_moved_in WHERE task_id = ${taskId}`
    ).at(0)
    const repos = storedRepos.safeParse(row?.repos)
    return row === undefined ? null : { ...row, repos: repos.success ? repos.data : [] }
  },
}
