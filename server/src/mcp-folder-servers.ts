import { capabilityCache } from './capabilities.js'
import { tasks } from './db.js'
import { mcpToolPrefix } from './mcp-off-context.js'

/** The scopes of a server a folder sets up itself, which Claude Code runs before a user server. */
const FOLDER_SCOPES: ReadonlySet<string> = new Set(['project', 'local'])

interface ScopedServer {
  name: string
  scope: string
}

/** The servers each agent's latest session reported with their scope, by task. */
const reported = new Map<string, readonly ScopedServer[]>()

/**
 * Keeps the servers the agent's newest session report gave with their scope, in place of any
 * earlier report; a report with none scoped leaves the agent to the probe of its working folder.
 */
export function noteFolderServers(taskId: string, servers: readonly { name: string; scope?: string }[]): void {
  const scoped = servers.flatMap((one) => (one.scope === undefined ? [] : [{ name: one.name, scope: one.scope }]))
  if (scoped.length > 0) {
    reported.set(taskId, scoped)
  } else {
    reported.delete(taskId)
  }
}

/** Forgets what an agent's sessions reported, as the agent is archived. */
export function forgetFolderServers(taskId: string): void {
  reported.delete(taskId)
}

const shadows = (server: string) => (one: { name: string; scope?: string | null }) =>
  FOLDER_SCOPES.has(one.scope ?? '') && mcpToolPrefix(one.name) === `mcp__${server}__`

/**
 * Whether the server a call of this agent names is one its own folder sets up, a project or
 * local entry Claude Code runs in place of the user's server of that name: by what the agent's
 * session reported, else by the probe of its working folder. No other agent is affected.
 */
export async function shadowedFor(taskId: string, server: string): Promise<boolean> {
  const own = reported.get(taskId)
  if (own !== undefined) {
    return own.some(shadows(server))
  }
  const task = await tasks.get(taskId)
  const snapshot = task === undefined ? undefined : capabilityCache.cached(task.cwd)
  return snapshot?.servers.some(shadows(server)) === true
}
