import os from 'node:os'
import {
  DEFAULT_PROFILE_ID,
  fromMcpChoices,
  mcpEnabled,
  smallWindow,
  windowTokens,
  type AuditActor,
  type McpChoices,
  type McpSelectionEntry,
  type McpSelectionKind,
  type McpServer,
  type StoredRuntime,
  type Task,
  type TaskMcpServer,
} from '@seti/shared'
import { audit } from './audit.js'
import { capabilityCache } from './capabilities.js'
import { tasks } from './db.js'
import { refuseAgent } from './ea-guard.js'
import { watchToolChanges } from './inherited-tools.js'
import { isBorrowed, localServers, ownProjects, readHostConfig, tilde } from './mcp-borrowed.js'
import { hostStates } from './mcp-host.js'
import { mcpGone } from './mcp-presence.js'
import { endpointOf } from './model-endpoints.js'
import { probedServerProblem } from './runtimes/capabilities.js'
import { DIRECT, type SettingsWrite } from './settings-write.js'
import { credentialAccess } from './store/credential-access.js'
import { mcpDefaults, taskMcpChoices } from './store/mcp.js'
import { type ToolChange, toolsChanged } from './tools-pending.js'
import { signalWorkspaces } from './workspace/dir.js'

const byName = (a: string, b: string) => a.localeCompare(b, 'en')

export function selectionKind(server: McpServer): McpSelectionKind {
  if (server.transport?.type === 'claudeai-proxy' || server.scope === 'claudeai') {
    return 'connector'
  }
  return server.source === 'plugin' ? 'plugin' : 'config'
}

/** The servers of every probe this process holds, first probe first, one row per name. */
export function knownServers(snapshots = capabilityCache.all()): McpServer[] {
  const seen = new Map<string, McpServer>()
  for (const server of snapshots.flatMap((snapshot) => snapshot.servers)) {
    if (!seen.has(server.name)) {
      seen.set(server.name, server)
    }
  }
  return [...seen.values()]
}

/**
 * A plugin's server or a claude.ai connector that no probe lists, so its source is gone: only
 * a probe sees them. A config file server stays until its config drops it.
 */
export function unloadable(name: string, known = knownServers().some((server) => server.name === name)): boolean {
  return !known && (name.startsWith('plugin:') || name.startsWith('claude.ai '))
}

/** Names of the servers an agent leaves out: turned off by its own choice or by default. */
export function deniedServers(defaults: McpChoices, choices: McpChoices): string[] {
  const named = new Set([...Object.keys(defaults), ...Object.keys(choices)])
  return [...named].filter((name) => !mcpEnabled(name, defaults, choices)).toSorted(byName)
}

/** Which servers are local to other directories: for one agent's directories, or for any agent. */
interface LocalScope {
  local: ReadonlyMap<string, readonly string[]>
  borrowed: (name: string) => boolean
}

function localScope(own: readonly string[] | null): LocalScope {
  const local = localServers(readHostConfig())
  return { local, borrowed: isBorrowed(local, own) }
}

/** A server's default: its Default row, else off for a local server of other directories. */
const defaultOf = (name: string, defaults: McpChoices, scope: LocalScope) => defaults[name] ?? !scope.borrowed(name)

/** Every server Seti knows by name: probed ones, and defaults or choices set for others. */
function catalog(
  servers: readonly McpServer[],
  defaults: McpChoices,
  scope: LocalScope,
  choices: McpChoices = {},
): Omit<McpSelectionEntry, 'host'>[] {
  const probed = new Map(servers.map((server) => [server.name, selectionKind(server)]))
  const names = new Set([...probed.keys(), ...Object.keys(defaults), ...Object.keys(choices)])
  return [...names].toSorted(byName).map((name) => ({
    name,
    kind: probed.get(name) ?? null,
    default_enabled: defaultOf(name, defaults, scope),
    known: probed.has(name),
    local_to: (scope.local.get(name) ?? []).map((dir) => tilde(dir)),
  }))
}

/** The catalog without servers gone from every config, which a stale probe may still list. */
async function presentCatalog(...args: Parameters<typeof catalog>): Promise<McpSelectionEntry[]> {
  const [gone, hosts] = await Promise.all([mcpGone(), hostStates()])
  return catalog(...args)
    .filter((entry) => !gone(entry.name))
    .map((entry) => ({ ...entry, host: hosts.get(entry.name) ?? null }))
}

/** Probes the home scope when nothing is probed yet, so a first visit still lists servers. */
async function probedServers(): Promise<McpServer[]> {
  if (capabilityCache.all().length === 0) {
    await capabilityCache.get(os.homedir()).catch(() => undefined)
  }
  return knownServers()
}

/** Every server with its default; `probe` false lists only what is probed already, at once. */
export async function mcpCatalog(probe = true): Promise<McpSelectionEntry[]> {
  const servers = probe ? await probedServers() : knownServers()
  return presentCatalog(servers, await mcpDefaults.all(), localScope(null))
}

/** The scope of a task's directories; a task that is gone counts as elsewhere. */
async function taskScope(taskId: string): Promise<LocalScope> {
  const task = await tasks.get(taskId)
  return localScope(task === undefined ? null : ownProjects(task.cwd))
}

/** A task's own choices and its credential's set for MCP servers. */
async function taskChoices(taskId: string) {
  const profileId = (await tasks.get(taskId))?.profile_id ?? DEFAULT_PROFILE_ID
  const [choices, set] = await Promise.all([taskMcpChoices.get(taskId), credentialAccess.of(profileId, 'mcp')])
  return { choices, set }
}

/** Whether the task's model has a declared window too small for the servers on by default. */
async function onSmallWindow(taskId: string): Promise<boolean> {
  const task = await tasks.get(taskId)
  const endpoint = task === undefined ? null : await endpointOf(task)
  return endpoint !== null && smallWindow(windowTokens(endpoint.context_k))
}

/** Every server the host's config, the probe or a default names, each off by default. */
function allOff(defaults: McpChoices): McpChoices {
  const host = readHostConfig()
  const top = typeof host.mcpServers === 'object' && host.mcpServers !== null ? Object.keys(host.mcpServers) : []
  const names = [...knownServers().map((server) => server.name), ...Object.keys(defaults), ...top]
  return Object.fromEntries([...names, ...localServers(host).keys()].map((name) => [name, false]))
}

/** A task's servers; on a small model window those on only by default start off. */
export async function taskMcpServers(taskId: string, probe = true): Promise<TaskMcpServer[]> {
  const [defaults, { choices, set }, scope, small] = await Promise.all([
    mcpDefaults.all(),
    taskChoices(taskId),
    taskScope(taskId),
    onSmallWindow(taskId),
  ])
  const servers = probe ? await probedServers() : knownServers()
  return (await presentCatalog(servers, defaults, scope, { ...set, ...choices })).map((entry) => ({
    ...entry,
    default_enabled: entry.default_enabled && !small,
    choice: choices[entry.name] ?? null,
    credential: set[entry.name] ?? null,
    enabled: choices[entry.name] ?? set[entry.name] ?? (entry.default_enabled && !small),
    borrowed: scope.borrowed(entry.name),
  }))
}

/** One server's default for a task, or for any agent without one, without probing. */
export async function mcpDefaultFor(name: string, taskId: string | null): Promise<boolean> {
  const scope = taskId === null ? localScope(null) : await taskScope(taskId)
  return defaultOf(name, await mcpDefaults.all(), scope)
}

/** Why the runtime's agents cannot use each server probed so far, by name; null when they can. */
export function serverProblems(runtime: StoredRuntime): (name: string) => string | null {
  const known = new Map(knownServers().map((server) => [server.name, server]))
  return (name) => {
    const server = known.get(name)
    return server === undefined ? null : probedServerProblem(runtime, server)
  }
}

/**
 * Names of the servers a task loads, leaves out and cannot use on its runtime, from what is
 * probed already, for task.md; a plugin's or connector's server that is gone is left out.
 */
export async function taskMcpNames(
  task: Pick<Task, 'id' | 'runtime'>,
): Promise<{ enabled: string[]; disabled: string[]; unusable: string[] }> {
  const problem = serverProblems(task.runtime)
  const all = await taskMcpServers(task.id, false)
  const servers = all.filter((s) => problem(s.name) === null)
  const names = (on: boolean) =>
    servers.filter((s) => s.enabled === on && (on ? s.known : !unloadable(s.name, s.known))).map((s) => s.name)
  const unusable = all.filter((s) => problem(s.name) !== null).map((s) => s.name)
  return { enabled: names(true), disabled: names(false), unusable }
}

/** Local servers of other directories as off, unless a default of the user's turns one on. */
const lentOff = (scope: LocalScope, defaults: McpChoices): McpChoices => ({
  ...Object.fromEntries([...scope.local.keys()].filter(scope.borrowed).map((name) => [name, false])),
  ...defaults,
})

/**
 * What a task's session leaves out, read at every session start and in its setup key. A local
 * server of other directories is off unless turned on, as its list shows, and so is its sign-in.
 */
export async function taskDeniedServers(taskId: string): Promise<string[]> {
  const [defaults, { choices, set }, small, scope] = await Promise.all([
    mcpDefaults.all(),
    taskChoices(taskId),
    onSmallWindow(taskId),
    taskScope(taskId),
  ])
  return deniedServers(small ? allOff(defaults) : lentOff(scope, defaults), { ...set, ...choices })
}

/** Connector ids of claude.ai connectors among the named servers, for the sandbox proxy. */
export const connectorIds = (names: readonly string[], servers: readonly McpServer[] = knownServers()) =>
  servers.flatMap((server) =>
    server.connector_id !== null && names.includes(server.name) ? [server.connector_id] : [],
  )

export async function setMcpDefault(
  name: string,
  enabled: boolean,
  write: SettingsWrite = DIRECT,
): Promise<McpSelectionEntry[]> {
  refuseAgent('change which MCP servers agents get by default')
  const fallback = !localScope(null).borrowed(name)
  const before = (await mcpDefaults.all())[name] ?? fallback
  const refresh = before === enabled ? null : await watchToolChanges({}, enabledMcp)
  await mcpDefaults.set(name, enabled, fallback, write.db)
  if (before !== enabled) {
    await write.after(async () => {
      await mcpDefaultSaved(name, enabled)
      await refresh?.()
    })
  }
  return mcpCatalog()
}

async function mcpDefaultSaved(name: string, enabled: boolean): Promise<void> {
  await audit.record({
    actor: 'user',
    kind: 'mcp.default_changed',
    subject_type: 'mcp_server',
    subject_id: name,
    summary: `Turned MCP server ${name} ${enabled ? 'on' : 'off'} by default for agents without their own choice`,
    detail: { server: name, enabled },
  })
  signalWorkspaces('task')
}

const choiceList = (choices: McpChoices) => {
  const { mcp_enabled, mcp_disabled } = fromMcpChoices(choices)
  return { mcp_enabled, mcp_disabled }
}

/** Replaces a task's choices; the session restarts with them at its next turn. */
export async function setTaskMcpChoices(task: Task, choices: McpChoices, actor: AuditActor = 'user'): Promise<void> {
  const before = await taskMcpChoices.get(task.id)
  const deniedBefore = new Set(await taskDeniedServers(task.id))
  await taskMcpChoices.set(task.id, choices)
  const was = choiceList(before)
  const now = choiceList(choices)
  if (JSON.stringify(was) === JSON.stringify(now)) {
    return
  }
  await audit.record({
    actor,
    kind: 'task.mcp_changed',
    subject_type: 'task',
    subject_id: task.id,
    summary: `Changed the MCP servers of task "${task.title}"`,
    detail: { title: task.title, ...now },
  })
  signalWorkspaces('task', task.id)
  const deniedAfter = new Set(await taskDeniedServers(task.id))
  const turned = [...new Set([...deniedBefore, ...deniedAfter])].filter(
    (n) => deniedBefore.has(n) !== deniedAfter.has(n),
  )
  const changes = turned.map((name) => ({ kind: 'mcp' as const, id: name, name, on: deniedBefore.has(name) }))
  if (changes.length > 0) {
    await toolsChanged(task, changes, `Changed the MCP servers from the next turn`)
  }
}

export async function enabledMcp(task: Task): Promise<ToolChange[]> {
  return (await taskMcpServers(task.id, false))
    .filter((server) => server.enabled)
    .map((server) => ({ kind: 'mcp', id: server.name, name: server.name, on: true }))
}
