import {
  isolationOf,
  namesMachine,
  PROVIDERS,
  providerOf,
  urlAllowed,
  type AgentReach,
  type ReachUse,
  type Task,
} from '@seti/shared'
import { currentRequestSource } from './access.js'
import { effectiveAccess } from './agent-access.js'
import { agentMoving } from './agent-moving.js'
import { agentPaths } from './agent-paths.js'
import { claudeCredentialMode } from './claude-credential.js'
import { activeCodexLogin } from './codex-logins.js'
import { taskConnections } from './connection-egress.js'
import { sql } from './db.js'
import { fromAgent, refuseMod, refuseOtherAgent } from './ea-guard.js'
import { HttpError } from './http.js'
import { providerKeyConnection } from './provider-key.js'
import { endpointHostOf } from './proxy-grant.js'
import type { ModelLogin, ReachFacts } from './reach-facts.js'
import { reachItems } from './reach-groups.js'
import { allowedFor } from './store/change-requests.js'
import { codexSettings } from './store/codex-settings.js'
import { credentialHosts } from './store/credential-access.js'
import { egressDays } from './store/egress-days.js'
import { assignedLogin } from './store/profile-logins.js'
import { refusedHostLines } from './store/refused-hosts.js'
import { sandboxPolicy } from './store/sandbox.js'
import { socketDays } from './store/socket-days.js'
import { toolUsage } from './store/usage.js'

const DAY_MS = 24 * 60 * 60 * 1000

/** Reach lists hosts and keys by name: mods and paired devices need neither; agents see their own. */
function refuseReader(taskId: string): void {
  const what = 'read what an agent can reach'
  refuseMod(what)
  if (currentRequestSource()?.via === 'device') {
    throw new HttpError(403, `Paired devices cannot ${what}`)
  }
  refuseOtherAgent(taskId)
}

async function modelLogin(task: Task): Promise<ModelLogin> {
  const provider = providerOf(task.runtime)
  if (PROVIDERS[provider].key === 'login') {
    if (task.runtime === 'claude' && (await assignedLogin(task.profile_id, 'claude')) !== null) {
      return { kind: 'claude' }
    }
    return { kind: await claudeCredentialMode() }
  }
  if (
    task.runtime === 'codex' &&
    (await endpointHostOf(task)) === undefined &&
    (await codexSettings.get()).program === null &&
    (await activeCodexLogin(task.profile_id)) !== null
  ) {
    return { kind: 'chatgpt' }
  }
  return { kind: 'key', connection: (await providerKeyConnection(task, provider))?.name ?? null }
}

/** Refused hosts and ports the agent still cannot reach, as the allowlist stands now. */
async function stillRefused(taskId: string): Promise<ReachFacts['refused']> {
  const [lines, allowed] = await Promise.all([refusedHostLines.list(taskId), allowedFor(taskId)])
  return lines.filter(
    ({ host, port, reason }) => reason === 'machine' || !urlAllowed(`https://${host}:${String(port)}/`, allowed),
  )
}

/** Shared and credential allowlist entries that name this machine, by where each is listed. */
const machineEntries = (shared: readonly string[], credential: readonly string[]): ReachFacts['machineEntries'] => [
  ...shared.filter(namesMachine).map((entry) => ({ entry, source: 'default' as const })),
  ...credential.filter(namesMachine).map((entry) => ({ entry, source: 'credential' as const })),
]

/** The first day of a window of `days` up to today, in UTC. */
const windowStart = (days: number) => new Date(Date.now() - (days - 1) * DAY_MS).toISOString().slice(0, 10)

async function mcpUse(taskId: string, since: string): Promise<Map<string, ReachUse>> {
  const rows = await toolUsage.mcpByServer(sql, taskId, since)
  return new Map(rows.map((row) => [row.server, { requests: row.calls, writes: null, last_day: row.day }]))
}

async function reachFacts(task: Task, since: string, probe: boolean): Promise<ReachFacts> {
  const access = await effectiveAccess(task, probe)
  const [policy, connections, credential, refused, use, routes, model, sockets] = await Promise.all([
    sandboxPolicy.get(),
    taskConnections(task),
    credentialHosts.forTask(task.id),
    stillRefused(task.id),
    mcpUse(task.id, since),
    egressDays.byRoute(task.id, since),
    modelLogin(task),
    socketDays.forTask(task.id, since),
  ])
  return {
    task,
    access,
    isolation: isolationOf(task, policy.enabled),
    sandboxHere: policy.enabled,
    proxied: access.sandboxed || task.unsandboxed_proxy,
    provider: PROVIDERS[providerOf(task.runtime)].label,
    model,
    connections: connections.map(({ id, name, hosts }) => ({ id, name, hosts })),
    sharedHosts: policy.allowed_domains.length,
    credentialHosts: credential.length,
    refused,
    machineEntries: machineEntries(policy.allowed_domains, credential),
    files: agentPaths(task).files,
    mcpUse: use,
    routeUse: routes,
    sockets: isolationOf(task, policy.enabled) === 'open' ? sockets : [],
  }
}

/** The first day this agent's requests were counted: the later of its start and the counting's. */
async function countingSince(task: Task): Promise<string> {
  const counting = (await egressDays.since()) ?? new Date().toISOString().slice(0, 10)
  const created = task.created_at.slice(0, 10)
  return created > counting ? created : counting
}

/** Whether the record carries what would change in the sandbox: for the user and the EA only. */
const movingShown = (facts: ReachFacts, read: 'prompt' | 'route') =>
  read === 'route' && facts.isolation === 'none' && facts.sandboxHere && !fromAgent()

async function buildReach(task: Task, days: number, read: 'prompt' | 'route'): Promise<AgentReach> {
  const since = windowStart(days)
  const [facts, reached, counting] = await Promise.all([
    reachFacts(task, since, read === 'route'),
    egressDays.forTask(task.id, since),
    countingSince(task),
  ])
  const base = { task_id: task.id, isolation: facts.isolation, days, counting_since: counting }
  const moving = movingShown(facts, read) ? await agentMoving(task, facts.access) : null
  return { ...base, items: reachItems(facts), reached, sockets: [...facts.sockets], moving }
}

/** The record without the reader check, for the agent's prompt; it starts no MCP probe. */
export const reachOf = async (task: Task): Promise<AgentReach> => buildReach(task, 7, 'prompt')

/**
 * Everything the agent can reach in six groups, each item not plainly on with Seti's reason and
 * the one lever that changes it. It reads and never changes; no value enters it.
 */
export async function agentReach(task: Task, days = 7): Promise<AgentReach> {
  refuseReader(task.id)
  return buildReach(task, days, 'route')
}
