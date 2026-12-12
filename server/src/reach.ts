import { PROVIDERS, providerOf, urlAllowed, type AgentReach, type ReachUse, type Task } from '@seti/shared'
import { currentRequestSource } from './access.js'
import { effectiveAccess } from './agent-access.js'
import { agentPaths } from './agent-paths.js'
import { claudeCredentialMode } from './claude-credential.js'
import { taskConnections } from './connection-egress.js'
import { sql } from './db.js'
import { refuseMod, refuseOtherAgent } from './ea-guard.js'
import { HttpError } from './http.js'
import { providerKeyConnection } from './provider-key.js'
import type { ModelLogin, ReachFacts } from './reach-facts.js'
import { reachItems } from './reach-groups.js'
import { allowedFor } from './store/change-requests.js'
import { credentialHosts } from './store/credential-access.js'
import { refusedHostLines } from './store/refused-hosts.js'
import { sandboxPolicy } from './store/sandbox.js'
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
    return { kind: await claudeCredentialMode() }
  }
  return { kind: 'key', connection: (await providerKeyConnection(task, provider))?.name ?? null }
}

/** Refused hosts the agent still cannot reach, as the allowlist stands now. */
async function stillRefused(taskId: string): Promise<ReachFacts['refused']> {
  const [lines, allowed] = await Promise.all([refusedHostLines.list(taskId), allowedFor(taskId)])
  return lines.filter(({ host }) => !urlAllowed(`https://${host}/`, allowed))
}

async function mcpUse(taskId: string, days: number): Promise<Map<string, ReachUse>> {
  const since = new Date(Date.now() - (days - 1) * DAY_MS).toISOString().slice(0, 10)
  const rows = await toolUsage.mcpByServer(sql, taskId, since)
  return new Map(rows.map((row) => [row.server, { requests: row.calls, writes: null, last_day: row.day }]))
}

async function reachFacts(task: Task, days: number, probe: boolean): Promise<ReachFacts> {
  const access = await effectiveAccess(task, probe)
  const [policy, connections, credential, refused, use, model] = await Promise.all([
    sandboxPolicy.get(),
    taskConnections(task),
    credentialHosts.forTask(task.id),
    stillRefused(task.id),
    mcpUse(task.id, days),
    modelLogin(task),
  ])
  return {
    task,
    access,
    isolation: access.sandboxed ? 'closed' : 'none',
    sandboxHere: policy.enabled,
    proxied: access.sandboxed || task.unsandboxed_proxy,
    provider: PROVIDERS[providerOf(task.runtime)].label,
    model,
    connections: connections.map(({ id, name, hosts }) => ({ id, name, hosts })),
    sharedHosts: policy.allowed_domains.length,
    credentialHosts: credential.length,
    refused,
    files: agentPaths(task).files,
    mcpUse: use,
  }
}

/** The record without the reader check, for Seti's own use; the prompt starts no MCP probe. */
export async function reachOf(task: Task, days = 7, probe = true): Promise<AgentReach> {
  const facts = await reachFacts(task, days, probe)
  return { task_id: task.id, isolation: facts.isolation, days, items: reachItems(facts) }
}

/**
 * Everything the agent can reach in six groups, each item not plainly on with Seti's reason and
 * the one lever that changes it. It reads and never changes; no value enters it.
 */
export async function agentReach(task: Task, days = 7): Promise<AgentReach> {
  refuseReader(task.id)
  return reachOf(task, days)
}
