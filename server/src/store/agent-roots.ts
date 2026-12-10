import { agentPaths, type AgentPaths } from '../agent-paths.js'
import { sql } from '../db.js'

/** Each agent's root, the folder holding all its folders; null keeps it in the older layout. */
export const agentRoots = {
  /** The agent's root; null for the older layout or an agent that does not exist. */
  get: async (taskId: string): Promise<string | null> =>
    (await sql<{ root: string | null }[]>`SELECT root FROM task WHERE id = ${taskId}`).at(0)?.root ?? null,
  set: async (taskId: string, root: string) => {
    await sql`UPDATE task SET root = ${root} WHERE id = ${taskId}`
  },
}

/** The agent's folders when only its id is at hand, its root read from the database. */
export const agentPathsById = async (taskId: string): Promise<AgentPaths> =>
  agentPaths({ id: taskId, root: await agentRoots.get(taskId) })
