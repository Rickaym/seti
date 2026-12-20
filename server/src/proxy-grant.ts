import {
  endpointHost,
  PROVIDERS,
  providerOf,
  type GrantConnection,
  type ProviderId,
  type ProxyGrant,
  type Task,
} from '@seti/shared'
import { hostLoginKey } from './claude-logins.js'
import { activeCodexLogin } from './codex-logins.js'
import { grantConnections, taskConnections } from './connection-egress.js'
import { ruleCaHosts } from './egress-rules.js'
import { bearerTargets } from './mcp-bearers.js'
import { connectorIds, taskDeniedServers } from './mcp-selection.js'
import { endpointOf } from './model-endpoints.js'
import { providerKeyConnection } from './provider-key.js'
import type { RuntimeId } from './runtimes/adapter.js'
import { mcpHosts, mcpTargets, mcpTokens } from './sandbox-mcp.js'
import { codexSettings } from './store/codex-settings.js'
import { assignedLogin } from './store/profile-logins.js'

/** An agent's connections: its own, and its key for the provider wherever that comes from. */
async function keyedConnections(task: Task, provider: ProviderId): Promise<GrantConnection[]> {
  const own = grantConnections(await taskConnections(task))
  const key = await providerKeyConnection(task, provider)
  return key === null || own.some((each) => each.id === key.id) ? own : [...own, key]
}

/** The host of the custom endpoint the agent's model runs on, if it runs on one. */
export async function endpointHostOf(task: Task, runtime: RuntimeId = task.runtime): Promise<string | undefined> {
  const endpoint = await endpointOf({ runtime, requested_model: task.requested_model })
  return endpoint === null ? undefined : endpointHost(endpoint.base_url)
}

/** The grant of an agent whose provider takes a connection's key: nothing of Claude's. */
function keyedGrant(
  provider: ProviderId,
  connections: GrantConnection[],
  denied: ReadonlySet<string>,
  endpoint: string | undefined,
): ProxyGrant {
  return {
    login: null,
    anthropic: false,
    modelHosts: [...PROVIDERS[provider].hosts],
    ...(endpoint === undefined ? {} : { endpointHost: endpoint }),
    connections,
    mcp: mcpTargets(mcpTokens, denied),
    deniedConnectors: [],
    caHosts: [...new Set([...mcpHosts(), ...ruleCaHosts(connections)])],
  }
}

/** The grant of an agent signed in with the host's Claude login: Anthropic and its connectors. */
function loginGrant(provider: ProviderId, connections: GrantConnection[], denied: ReadonlySet<string>): ProxyGrant {
  return {
    login: hostLoginKey(),
    anthropic: true,
    modelHosts: [...PROVIDERS[provider].hosts],
    connections,
    mcp: mcpTargets(mcpTokens, denied),
    deniedConnectors: connectorIds([...denied]),
    caHosts: [...new Set([...mcpHosts(), ...ruleCaHosts(connections)])],
  }
}

/** The connections the agent's proxy swaps on this runtime, read from the store. */
export async function grantedConnections(task: Task, runtime: RuntimeId = task.runtime): Promise<GrantConnection[]> {
  const provider = providerOf(runtime)
  return PROVIDERS[provider].key === 'login'
    ? grantConnections(await taskConnections(task))
    : keyedConnections(task, provider)
}

/** What the agent's egress proxy applies, read from the store, and the MCP servers it turned off. */
export async function proxyGrant(
  task: Task,
  runtime: RuntimeId = task.runtime,
): Promise<{ grant: ProxyGrant; denied: Set<string> }> {
  const denied = new Set(await taskDeniedServers(task.id))
  const connections = await grantedConnections(task, runtime)
  const provider = providerOf(runtime)
  const grant =
    PROVIDERS[provider].key === 'login'
      ? loginGrant(provider, connections, denied)
      : keyedGrant(provider, connections, denied, await endpointHostOf(task, runtime))
  if (runtime === 'claude') {
    const id = await assignedLogin(task.profile_id, 'claude')
    if (id !== null) {
      grant.login = `profile:${id}`
    }
  }
  const targets = (await bearerTargets(task.id)).filter(({ name }) => !denied.has(name))
  if (targets.length > 0) {
    grant.mcpBearers = targets.map(({ name }) => name)
    grant.mcp = [...new Set([...grant.mcp, ...targets.map(({ host }) => `${host}:443`)])]
    grant.caHosts = [...new Set([...grant.caHosts, ...targets.map(({ host }) => host)])]
  }
  if (runtime === 'codex' && grant.endpointHost === undefined && (await codexSettings.get()).program === null) {
    const login = await activeCodexLogin(task.profile_id)
    if (login !== null) {
      grant.codexAccount = login
    }
  }
  return { grant, denied }
}
