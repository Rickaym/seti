import {
  localServerNote,
  type AccessItem,
  type McpSelectionKind,
  type McpSessionState,
  type Task,
  type TaskMcpServer,
} from '@seti/shared'
import { sandboxed } from './aws-access.js'
import { bearerTargets } from './mcp-bearers.js'
import { ownProjects, readHostConfig, taskBorrowedServers } from './mcp-borrowed.js'
import { hostedNames } from './mcp-host.js'
import { mcpCatalog, serverProblems, taskMcpServers, unloadable } from './mcp-selection.js'
import { sandboxState, sessionMcp, sessionState } from './mcp-session-status.js'
import { tokenServers } from './mcp-sign-in.js'
import { serverPlugin, taskPluginsOff } from './plugins.js'
import { grantedConnections } from './proxy-grant.js'
import { loadsUserServers } from './runtimes/capabilities.js'
import { headerCovers, sandboxGap, type SandboxGap } from './sandbox-claude-json.js'
import { signedInServers } from './sandbox-mcp.js'

const MCP_KIND: Record<McpSelectionKind, string> = { config: 'configured', plugin: 'plugin', connector: 'claude.ai' }

type Json = Record<string, unknown>

const entryOf = (servers: unknown, name: string): unknown =>
  typeof servers === 'object' && servers !== null && name in servers ? (servers as Json)[name] : undefined

/** Why the agent's sandbox leaves each configured server out; never for an unsandboxed agent. */
async function sandboxGaps(task: Task): Promise<(name: string, config: unknown) => SandboxGap | null> {
  return (await sandboxed(task)) ? gapsInSandbox(task) : () => null
}

/** Why a sandbox would leave each configured server out, whether or not the agent runs in one. */
async function gapsInSandbox(task: Task): Promise<(name: string, config: unknown) => SandboxGap | null> {
  const signedIn = new Set([...signedInServers(), ...(await bearerTargets(task.id)).map(({ name }) => name)])
  const hosted = new Set(await hostedNames())
  const covered = headerCovers(await grantedConnections(task))
  return (name, config) =>
    config === undefined || hosted.has(name) ? null : sandboxGap(name, config, signedIn, covered)
}

/** Each server's config as the agent's runtime reads it: the user's, its projects', borrowed. */
async function serverConfigs(task: Task): Promise<(name: string) => unknown> {
  const host = readHostConfig()
  const projects = (host.projects ?? {}) as Json
  const borrowed = await taskBorrowedServers(task, host)
  const own = [host, ...ownProjects(task.cwd).map((key) => projects[key])].map((entry) =>
    typeof entry === 'object' && entry !== null && 'mcpServers' in entry ? entry.mcpServers : undefined,
  )
  return (name) => [...own, borrowed].map((servers) => entryOf(servers, name)).find((entry) => entry !== undefined)
}

/**
 * The agent's enabled MCP servers whose config holds keys or values a sandbox leaves out, as
 * they would be for it in a sandbox; names only.
 */
export async function serversLeftOut(task: Task): Promise<string[]> {
  const enabled = (await taskMcpServers(task.id, false)).filter((server) => server.enabled)
  if (enabled.length === 0 || !loadsUserServers(task.runtime)) {
    return []
  }
  const configOf = await serverConfigs(task)
  const gapOf = await gapsInSandbox(task)
  return enabled.flatMap((server) => {
    const config = configOf(server.name)
    return config !== undefined && gapOf(server.name, config) !== null ? [server.name] : []
  })
}

/**
 * How each enabled server stands for the agent: left out of its sandbox, else as its latest
 * session has it; null before its first session.
 */
async function sessionStates(task: Task): Promise<(name: string) => McpSessionState | null> {
  const report = await sessionMcp(task.id)
  const configOf = await serverConfigs(task)
  const gapOf = await sandboxGaps(task)
  const pluginsOff = await taskPluginsOff(task.id)
  const stored = tokenServers()
  return (name) => {
    const config = configOf(name)
    const gap = gapOf(name, config)
    if (report === null) {
      return gap === null ? null : sandboxState(gap, new Date().toISOString())
    }
    const context = {
      config,
      gap,
      tokenStored: stored.has(name),
      inSetup: config !== undefined,
      pluginOff: pluginsOff.get(serverPlugin(name) ?? ''),
    }
    return sessionState(name, report, context)
  }
}

/** How the agent's latest session has an enabled server; null when off or before any session. */
export const taskMcpSession = async (task: Task, name: string): Promise<McpSessionState | null> =>
  (await mcpItems(task)).find((item) => item.id === name)?.session ?? null

function mcpDetail(server: TaskMcpServer): string {
  if (server.borrowed) {
    return localServerNote(server.local_to, server.default_enabled)
  }
  return server.kind === null ? 'not configured' : MCP_KIND[server.kind]
}

/**
 * The user's MCP servers as access items, each with why the agent's runtime cannot use it;
 * `probe` false lists only what is probed already, without starting a probe.
 */
export async function mcpItems(task: Task | null, probe = true): Promise<AccessItem[]> {
  const servers: TaskMcpServer[] =
    task === null
      ? (await mcpCatalog()).map((entry) => ({
          ...entry,
          choice: null,
          credential: null,
          enabled: entry.default_enabled,
          borrowed: entry.local_to.length > 0,
        }))
      : await taskMcpServers(task.id, probe)
  const stateOf = task === null || !loadsUserServers(task.runtime) ? () => null : await sessionStates(task)
  const problem = task === null ? () => null : serverProblems(task.runtime)
  return servers
    .filter((server) => !unloadable(server.name, server.known))
    .map((server) => {
      const unusable = problem(server.name)
      return {
        kind: 'mcp',
        id: server.name,
        name: server.name,
        detail: mcpDetail(server),
        default_enabled: server.default_enabled,
        credential: server.credential,
        override: server.choice,
        enabled: server.enabled,
        jump_for: [],
        missing_key: [],
        session: server.enabled && unusable === null ? stateOf(server.name) : null,
        unusable,
      }
    })
}
