import path from 'node:path'
import { providerOf, type CpuCap, type MemoryCap, type ProxyGrant, type SandboxPolicy, type Task } from '@seti/shared'
import { taskSsh } from './agent-access.js'
import { profileAws, taskAws } from './aws-access.js'
import { connectorCredential } from './claude-credential.js'
import { codexProgram } from './codex-status.js'
import { GEMINI_ROOT } from './config.js'
import { containersUnavailable } from './containers/prereqs.js'
import { effectiveCpuCap } from './cpu-cap.js'
import { versionDir } from './gemini-fetch.js'
import { GEMINI_PIN } from './gemini-pin.js'
import { geminiEntry } from './gemini-status.js'
import { agentTokenStamp } from './github-token.js'
import { hostProxyEnv } from './host-proxy.js'
import { launcherFrom, sandboxFrom } from './launcher.js'
import { taskBorrowedServers } from './mcp-borrowed.js'
import { effectiveCap } from './memory-cap.js'
import type { ScopeKind } from './memory-scope.js'
import { endpointOf } from './model-endpoints.js'
import { relayedNames } from './native-runtime.js'
import { pluginSources } from './plugin-sources.js'
import { taskPluginConfigs } from './plugins.js'
import { providerKeyConnection } from './provider-key.js'
import { proxyGrant } from './proxy-grant.js'
import { movedFromOf } from './root-move-links.js'
import type { RuntimeId } from './runtimes/adapter.js'
import { runsUnsandboxed } from './runtimes/capabilities.js'
import type { MovedFrom } from './sandbox-moved.js'
import type { PluginSource } from './sandbox-plugin-sources.js'
import { sharedToolFolders, TOOL_SERVER } from './shared-tools.js'
import type { SshReach } from './ssh-config.js'
import { knownHostsText, publicKeys } from './ssh-files.js'
import { connectionRows } from './store/connections.js'
import { sandboxPolicy } from './store/sandbox.js'
import type { SshHostRow } from './store/ssh.js'

/** The ssh a sandbox renders: the hosts on the way, their known host keys and public keys. */
export interface SshPlan {
  hosts: SshHostRow[]
  knownHosts: string
  /** Public keys by key id; the private halves reach the node's ssh agent by ask. */
  publicKeys: Record<string, string>
}

/** What a sandbox around the agent's process is made of, with no value in it. */
/** The caps the agent's container engine runs under, the agent's own. */
export interface ContainersPlan {
  cap: MemoryCap
  cpu: CpuCap
}

export interface SandboxPlan {
  policy: SandboxPolicy
  /** Its own network, loopback to its proxy only; or this machine's, for Host network. */
  network: 'own' | 'host'
  /** Plugin or runtime program, tool server and shared tool folders the sandbox mounts read-only. */
  readOnly: string[]
  /** A Claude Code agent's local plugin marketplaces that no agent can write, checked now. */
  pluginSources: PluginSource[]
  grant: ProxyGrant
  /** The MCP servers the agent turned off. */
  denied: string[]
  /** The borrowed MCP servers the agent may use, by name; their settings stay in the host file. */
  borrowed: string[]
  /** The MCP servers Seti runs on the host and relays, which the sandbox never starts itself. */
  hosted: string[]
  ssh: SshPlan | null
  github: boolean
  connectors: boolean
  aws: { region: string } | null
  /** The caps of the agent's container engine while its Docker switch is on and the host can run it. */
  docker?: ContainersPlan | null
  /**
   * Present for a Codex agent, whose sandbox holds no Claude configuration: the variable of the
   * connection that carries its OpenAI key, or null when it has none.
   */
  codex?: { modelKey: string | null; account?: string }
  /** Present for a Gemini agent, likewise: the variable of the connection with its Gemini API key. */
  gemini?: { modelKey: string | null }
  /** Present for an agent moved from the older layout, until it is archived: its old folders. */
  movedFrom?: MovedFrom
}

/**
 * Everything a process of the agent starts from besides the runtime's spec: its caps, and its
 * sandbox when it runs in one. The control plane reads it; the node only applies it.
 */
export interface LaunchPlan {
  memory: MemoryCap
  cpu: CpuCap
  sandbox: SandboxPlan | null
  /** Connection variables an unsandboxed process holds, set to their placeholders. */
  grant: ProxyGrant
  /**
   * Outside the sandbox with Seti's proxy on: its processes get the proxy's loopback URL, and
   * GitHub's placeholder where the credential has a token. Null otherwise.
   */
  hostProxy: { github: boolean } | null
}

export async function sshPlan(reach: SshReach): Promise<SshPlan | null> {
  if (reach.usable.length === 0) {
    return null
  }
  return {
    hosts: reach.hosts,
    knownHosts: await knownHostsText(reach.knownHosts),
    publicKeys: await publicKeys(reach.hosts),
  }
}

/** The caps of the agent's container engine when its Docker switch is on and the host can run one. */
async function dockerPlan(task: Task): Promise<ContainersPlan | null> {
  if (!task.docker || (await containersUnavailable()) !== null) {
    return null
  }
  return { cap: await effectiveCap(task.id), cpu: await effectiveCpuCap(task.id) }
}

/** The folder of the program a Codex agent runs, which its sandbox mounts read-only. */
async function codexFolders(): Promise<string[]> {
  // The executable alone cannot run code mode. Wait for the check before pinning its folder.
  const program = await codexProgram(true)
  return program === null ? [] : [path.dirname(program)]
}

/** The variable of a Codex agent's model key: its custom endpoint's, else its OpenAI key's. */
async function codexKey(task: Task): Promise<string | null> {
  const endpoint = await endpointOf(task)
  if (endpoint !== null) {
    return (await connectionRows.get(endpoint.connection_id))?.env ?? null
  }
  return (await providerKeyConnection(task, providerOf('codex')))?.env ?? null
}

/** A Codex agent's part of its plan, which leaves out Claude's plugins, servers and connectors. */
async function codexPart(task: Task, grant: ProxyGrant) {
  return {
    codex:
      grant.codexAccount === undefined
        ? { modelKey: await codexKey(task) }
        : { modelKey: null, account: grant.codexAccount },
    connectors: false,
    borrowed: [],
  }
}

/** The pinned Gemini CLI's version folder, which a Gemini agent's sandbox mounts read-only. */
async function geminiFolders(): Promise<string[]> {
  const entry = await geminiEntry()
  return entry === null ? [] : [versionDir(GEMINI_ROOT, GEMINI_PIN.version)]
}

/** A Gemini agent's part of its plan, which leaves out Claude's plugins, servers and connectors. */
async function geminiPart(task: Task) {
  return {
    gemini: { modelKey: (await providerKeyConnection(task, providerOf('gemini')))?.env ?? null },
    connectors: false,
    borrowed: [],
  }
}

/** The read-only folders of the agent's own runtime: its program, or Claude Code's plugins. */
async function ownFolders(task: Task, runtime: RuntimeId): Promise<string[]> {
  switch (runtime) {
    case 'codex':
      return codexFolders()
    case 'gemini':
      return geminiFolders()
    case 'claude':
      return (await taskPluginConfigs(task.id)).map((plugin) => plugin.path)
  }
}

/** The runtime's own part of the plan, which replaces Claude Code's defaults for another runtime. */
async function runtimePart(task: Task, runtime: RuntimeId, grant: ProxyGrant) {
  switch (runtime) {
    case 'codex':
      return codexPart(task, grant)
    case 'gemini':
      return geminiPart(task)
    case 'claude':
      return { pluginSources: await pluginSources() }
  }
}

/** What the agent's sandbox is made of under this policy. */
export async function sandboxPlanFor(
  task: Task,
  policy: SandboxPolicy,
  runtime: RuntimeId = task.runtime,
): Promise<SandboxPlan> {
  const { grant, denied } = await proxyGrant(task, runtime)
  const own = await ownFolders(task, runtime)
  const tools = await sharedToolFolders(task)
  return {
    policy,
    network: 'own',
    readOnly: tools.length === 0 ? own : [...own, TOOL_SERVER, ...tools],
    grant,
    denied: [...denied],
    borrowed: Object.keys(await taskBorrowedServers(task)),
    hosted: await relayedNames(),
    ssh: await sshPlan(await taskSsh(task.id)),
    github: (await agentTokenStamp(task.profile_id)) !== null,
    connectors: connectorCredential() !== null,
    aws: (await taskAws(task.id)) ? { region: (await profileAws(task.profile_id)).region } : null,
    docker: await dockerPlan(task),
    pluginSources: [],
    ...(await runtimePart(task, runtime, grant)),
    ...(await movedPart(task)),
  }
}

/** A moved agent's old folders, which its sandbox links to their new places. */
async function movedPart(task: Task): Promise<{ movedFrom?: MovedFrom }> {
  const movedFrom = await movedFromOf(task)
  return movedFrom === undefined ? {} : { movedFrom }
}

/** An unsandboxed agent's grant, with the loopback listener when Seti's proxy is on for it. */
async function hostGrant(task: Task, runtime: RuntimeId) {
  const { grant } = await proxyGrant(task, runtime)
  if (!task.unsandboxed_proxy) {
    return { grant, hostProxy: null }
  }
  const github = (await agentTokenStamp(task.profile_id)) !== null
  return { grant: { ...grant, loopback: true as const }, hostProxy: { github } }
}

/**
 * The open sandbox for an agent with Host network on: this machine's network, its proxy on
 * loopback with a token, no container engine and no ssh, whose keys only the proxy may route to
 * the agent's hosts. Only a runtime that may run outside the sandbox gets it.
 */
function shaped(task: Task, runtime: RuntimeId, plan: SandboxPlan): SandboxPlan {
  if (!task.host_network || !runsUnsandboxed(runtime)) {
    return plan
  }
  return { ...plan, network: 'host', grant: { ...plan.grant, loopback: true }, docker: null, ssh: null }
}

/** The agent's launch plan, read from the store and the host's settings. */
export async function launchPlan(task: Task, runtime: RuntimeId = task.runtime): Promise<LaunchPlan> {
  const policy = await sandboxPolicy.get()
  const sandbox =
    policy.enabled && task.sandbox ? shaped(task, runtime, await sandboxPlanFor(task, policy, runtime)) : null
  const memory = await effectiveCap(task.id)
  const cpu = await effectiveCpuCap(task.id)
  if (sandbox !== null) {
    return { memory, cpu, sandbox, grant: sandbox.grant, hostProxy: null }
  }
  return { memory, cpu, sandbox, ...(await hostGrant(task, runtime)) }
}

/**
 * The agent's plan as if it ran sandboxed on `runtime`, for a one-shot call on it, even where the
 * agent itself runs unsandboxed; null while the sandbox is off on this Seti.
 */
export async function oneShotPlan(task: Task, runtime: RuntimeId): Promise<LaunchPlan | null> {
  const policy = await sandboxPolicy.get()
  if (!policy.enabled) {
    return null
  }
  const sandbox = await sandboxPlanFor(task, policy, runtime)
  const memory = await effectiveCap(task.id)
  return { memory, cpu: await effectiveCpuCap(task.id), sandbox, grant: sandbox.grant, hostProxy: null }
}

/** The task's sandbox, from a plan read now; null when it runs unsandboxed. */
export const sandboxFor = async (task: Task) => sandboxFrom(task, await launchPlan(task))

/** Outside the sandbox with Seti's proxy on, the variables of its proxy, from a plan read now. */
export async function hostEnvFor(task: Task): Promise<Record<string, string>> {
  return task.unsandboxed_proxy ? hostProxyEnv(task.id, await launchPlan(task)) : {}
}

/** Where a task's process starts, from a plan read now. */
export const taskLauncher = async (task: Task, kind: ScopeKind, connections: boolean) =>
  launcherFrom(task, kind, connections, await launchPlan(task))
