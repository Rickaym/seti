import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {
  EGRESS_HOLD_MINUTES,
  type LiveGrant,
  type MachineClass,
  type ModelReach,
  type NodeAsk,
  type ProxyGrant,
  type RefusedReason,
} from '@seti/shared'
import { agentPathsOnDisk } from './agent-paths.js'
import { askInTime } from './ask-in-time.js'
import { SETI_HOME } from './config.js'
import { hostLabel, type Target } from './egress-answers.js'
import {
  connectionEnv,
  connectionPlaceholders,
  connectionRules,
  mcpLoginRules,
  type ConnectionValue,
} from './egress-connections.js'
import { modelOnly } from './egress-hosts.js'
import type { EgressPlaceholder } from './egress-placeholders.js'
import { startEgressProxy, type EgressProxy, type Upstream } from './egress-proxy.js'
import { reachedCounter, type ReachedCounter } from './egress-reached.js'
import { refusalReporter } from './egress-refusals.js'
import { ruleCaHosts, type EgressRule } from './egress-rules.js'
import { nodeLink } from './node-link.js'
import { proxyCa } from './proxy-owner.js'
import { awsToken, forgetAwsToken } from './sandbox-aws-token.js'
import { loadSandboxCa, sandboxCaFiles, type SandboxCa } from './sandbox-ca.js'
import { writeSandboxEnv } from './sandbox-env-file.js'
import { sshAgentSocket, stopSshAgent } from './ssh-agent.js'
import { MASTER_HOSTS } from './ssh-master.js'
import { openSshMasters, stopSshMasters } from './ssh-masters.js'
import { forgetLoopback, readLoopback, writeLoopback } from './task-loopback.js'

const CA_DIR = path.join(SETI_HOME, 'sandbox-ca')

let ca: Promise<SandboxCa> | null = null

/** The CAs that sign the hosts agents' proxies intercept, loaded once. */
async function sandboxCa(): Promise<SandboxCa> {
  ca ??= loadSandboxCa(CA_DIR).catch((e: unknown) => {
    ca = null
    throw e
  })
  return ca
}

/** The CA files a sandbox mounts; only the process that runs proxies loads and writes them. */
export const sandboxCaPublic = async () => proxyCa(sandboxCa, () => sandboxCaFiles(CA_DIR))

const proxies = new Map<string, Promise<EgressProxy>>()

/** Where proxies started from now on send their traffic, which only tests set; see below. */
interface TestEgress {
  upstream: Upstream
  refused: (host: string) => void
}

let testEgress: TestEgress | null = null

/**
 * For tests only: proxies started from now on reach their hosts through `egress.upstream` and
 * report each host they refuse. No setting, variable or route reaches this; a test proves that
 * only test files call it.
 */
export function routeEgressForTests(egress: TestEgress | null): void {
  testEgress = egress
}

/** What a task's session started with: its connection headers, MCP choices and login. */
interface SessionAccess {
  rules: readonly EgressRule[]
  placeholders: readonly EgressPlaceholder[]
  modelHosts: readonly string[]
  deniedConnectors: ReadonlySet<string>
  login: string | null
  anthropic: boolean
}

const access = new Map<string, SessionAccess>()
/** The grant each running proxy applies, which a change of connections updates in place. */
const grants = new Map<string, ProxyGrant>()
const modelProxies = new Map<string, Promise<EgressProxy>>()
const modelReaches = new Map<string, ModelReach>()
const NO_ACCESS: SessionAccess = {
  rules: [],
  placeholders: [],
  modelHosts: [],
  deniedConnectors: new Set(),
  login: null,
  anthropic: true,
}
const accessOf = (taskId: string) => access.get(taskId) ?? NO_ACCESS

/** A credential the control plane hands the proxy for one request; the node keeps none. */
const mint = async (taskId: string, ask: NodeAsk<'secret.mint'>) => (await askInTime(taskId, 'secret.mint', ask)).token

/** A connection's value, asked for each request, so a changed or removed one applies at once. */
export const connectionValueAsk =
  (taskId: string): ConnectionValue =>
  async (connection, refused) =>
    (await askInTime(taskId, 'connection.value', { connection: connection.id, refused })).value

/** Where the agent may open ssh to and whether it gets AWS credentials, asked when it matters. */
const reach = async (taskId: string) => askInTime(taskId, 'access.reach', {})

/** The id of the ssh-agent a task's masters use for key jump hosts, which no sandbox mounts. */
export const mastersAgent = (taskId: string) => `${taskId}/masters`

/**
 * Starts the agent's ssh agent, which asks for the keys of its usable hosts on every load, and
 * the masters of its password hosts, which ask for their passwords each time they start.
 */
export async function openTaskSsh(taskId: string): Promise<void> {
  const paths = agentPathsOnDisk(taskId)
  const keys = async () => (await askInTime(taskId, 'ssh.keys', {})).keys
  await sshAgentSocket(taskId, paths.sshAgent, keys)
  const hosts = path.join(paths.sshMaster, MASTER_HOSTS)
  const masters = fs.existsSync(hosts) && fs.readFileSync(hosts, 'utf8').trim() !== ''
  await (masters ? sshAgentSocket(mastersAgent(taskId), paths.sshJumps, keys) : stopSshAgent(mastersAgent(taskId)))
  const dirs = { files: paths.ssh, master: paths.sshMaster, mux: paths.sshMux, agent: paths.sshJumps, run: paths.run }
  openSshMasters(taskId, dirs, {
    load: async () => (await askInTime(taskId, 'ssh.passwords', {})).passwords,
    refused: async (refusal) => {
      await askInTime(taskId, 'ssh.refused', refusal)
    },
  })
}

/** An Anthropic credential, only for an agent whose runtime talks to Anthropic; else none is sent. */
async function anthropic(taskId: string, ask: NodeAsk<'secret.mint'>): Promise<string | null> {
  return accessOf(taskId).anthropic ? mint(taskId, ask) : null
}

const counters = new Map<string, ReachedCounter>()

/** The counter of what the agent's proxies let through, which reports to the control plane. */
function reachedOf(taskId: string): ReachedCounter {
  let counter = counters.get(taskId)
  if (counter === undefined) {
    counter = reachedCounter(async (counts) => {
      await nodeLink.journal(taskId, { type: 'egress.reached', counts }).catch((e: unknown) => {
        process.stderr.write(`sandbox: the requests of task ${taskId} went uncounted: ${String(e)}\n`)
      })
    })
    counters.set(taskId, counter)
  }
  return counter
}

/** Reports every agent's counts now, as a clean stop does before the process ends. */
export async function flushReached(): Promise<void> {
  await Promise.all([...counters.values()].map(async (counter) => counter.flush()))
}

/** Reports a request the proxy refused for carrying placeholders, which the control plane audits. */
const journalBlocked = (taskId: string) => (host: string, names: readonly string[]) => {
  void nodeLink.journal(taskId, { type: 'egress.blocked', host, names: [...names] }).catch(() => undefined)
}

/**
 * Reports each host and port the agent's proxy refused, and why, with its running count: a
 * service log line and a journal entry the control plane turns into one transcript line.
 */
function refusedReporter(taskId: string) {
  return refusalReporter<Target & { reason: RefusedReason; class?: MachineClass }>(
    (refused, count) => {
      const label = hostLabel(refused.host, refused.port)
      const why = refused.reason === 'machine' ? ' on this machine' : ''
      process.stderr.write(`sandbox: task ${taskId} was refused ${label}${why} (${String(count)} so far)\n`)
      void nodeLink.journal(taskId, { type: 'egress.refused', ...refused, count }).catch(() => undefined)
    },
    ({ host, port, reason }) => `${reason} ${hostLabel(host, port)}`,
  )
}

async function taskProxy(taskId: string, authority: SandboxCa): Promise<EgressProxy> {
  const existing = proxies.get(taskId)
  if (existing !== undefined) {
    return existing
  }
  const reportRefused = refusedReporter(taskId)
  const reportExpired = refusalReporter((server, count) => {
    process.stderr.write(
      `sandbox: task ${taskId} called MCP server ${server}, whose host sign-in expired (${String(count)} so far)\n`,
    )
  })
  const started = startEgressProxy({
    socketPath: path.join(agentPathsOnDisk(taskId).run, 'proxy.sock'),
    allowed: async () => (await askInTime(taskId, 'sandbox.hosts', {})).hosts,
    ca: authority,
    credentials: {
      claude: async () => anthropic(taskId, { kind: 'claude', login: accessOf(taskId).login }),
      github: async (owner) => mint(taskId, { kind: 'github', owner }),
      connector: async () => anthropic(taskId, { kind: 'connector' }),
    },
    rules: () => accessOf(taskId).rules,
    placeholders: () => accessOf(taskId).placeholders,
    modelHosts: () => accessOf(taskId).modelHosts,
    onBlocked: journalBlocked(taskId),
    connectorAllowed: (id) => !accessOf(taskId).deniedConnectors.has(id),
    ssh: async (target) => (await reach(taskId)).sshHops.includes(target),
    aws: {
      enabled: async () => (await reach(taskId)).aws,
      token: awsToken(taskId),
      credentials: async () => (await askInTime(taskId, 'aws.credentials', {})).credentials,
    },
    ...(testEgress === null ? {} : { upstream: testEgress.upstream }),
    onRefused: (host, port) => {
      testEgress?.refused(host)
      reportRefused({ host, port, reason: 'allowlist' })
    },
    onMachineRefused: (host, port, refused) => {
      reportRefused({ host, port, reason: 'machine', class: refused })
    },
    onAllowed: reachedOf(taskId).count,
    onSignInExpired: reportExpired,
    writeCheck: async (write) => askInTime(taskId, 'egress.write', write, (EGRESS_HOLD_MINUTES + 1) * 60_000),
  })
  proxies.set(taskId, started)
  started.catch(() => proxies.delete(taskId))
  return started
}

/** The hosts whose bodies stream unread: the provider's, and the custom endpoint's if any. */
const bodyUnread = ({ modelHosts, endpointHost }: Pick<ModelReach, 'modelHosts' | 'endpointHost'>) =>
  endpointHost === undefined ? modelHosts : [...modelHosts, endpointHost]

/** Hands the agent's proxy what it applies from now on. */
function applyGrant(taskId: string, grant: ProxyGrant): void {
  const value = connectionValueAsk(taskId)
  const mcp = async (url: URL) => askInTime(taskId, 'secret.mint', { kind: 'mcp', url: url.href })
  grants.set(taskId, grant)
  access.set(taskId, {
    rules: [...connectionRules(grant.connections, value), ...mcpLoginRules(grant.mcp, mcp)],
    placeholders: connectionPlaceholders(grant.connections, value),
    modelHosts: bodyUnread(grant),
    deniedConnectors: new Set(grant.deniedConnectors),
    login: grant.login,
    anthropic: grant.anthropic,
  })
}

const newToken = () => randomBytes(16).toString('hex')

/**
 * Opens the proxy's loopback listener for an agent outside the sandbox with the proxy on or on
 * Host network, on its last port and token where it can, so its running processes keep their
 * URL; on another port only with a new token; or closes it. Records where it listens for the
 * process that builds the agent's environment.
 */
async function matchLoopback(taskId: string, proxy: EgressProxy, on: boolean): Promise<void> {
  if (!on) {
    await proxy.loopback(null)
    forgetLoopback(taskId)
    return
  }
  const before = readLoopback(taskId)
  let token = before?.token ?? newToken()
  let port = await proxy.loopback({ token, port: before?.port ?? 0 })
  if (before !== null && port !== null && port !== before.port) {
    // Whatever holds the old port gets the old token from running processes; it must not work here.
    token = newToken()
    port = await proxy.loopback({ token, port })
  }
  if (port !== null && (before?.port !== port || before.token !== token)) {
    writeLoopback(taskId, { port, token })
  }
}

/** Starts the task's proxy with this grant, its CA first covering every host the proxy intercepts. */
export async function startProxy(taskId: string, grant: ProxyGrant): Promise<void> {
  applyGrant(taskId, grant)
  const authority = await sandboxCa()
  await authority.cover(grant.caHosts)
  fs.mkdirSync(agentPathsOnDisk(taskId).run, { recursive: true, mode: 0o700 })
  await matchLoopback(taskId, await taskProxy(taskId, authority), grant.loopback === true)
}

/** A grant or model reach with the live endpoint host in place of its own, or with none. */
function withEndpointHost<T extends { endpointHost?: string | undefined }>(value: T, host: string | undefined): T {
  const copy = { ...value }
  delete copy.endpointHost
  return host === undefined ? copy : { ...copy, endpointHost: host }
}

/** Hands an open maintenance proxy its key and endpoint host as the agent's grant has them now. */
async function remodel(taskId: string, live: LiveGrant): Promise<void> {
  const held = modelReaches.get(taskId)
  if (held === undefined) {
    return
  }
  const before = held.key
  const key = before === null ? null : (live.connections.find((each) => each.id === before.id) ?? null)
  await (await sandboxCa()).cover(key === null ? [] : ruleCaHosts([key]))
  modelReaches.set(taskId, withEndpointHost({ ...held, key }, live.endpointHost))
}

/**
 * Gives the agent's running proxies its connections and custom endpoint host as they are now,
 * keeping the rest of its grant, and writes their placeholders to the env file its sandbox's
 * shells read. False when no proxy runs for the agent; its next sandbox takes them at start.
 */
export async function regrantConnections(taskId: string, live: LiveGrant): Promise<boolean> {
  await remodel(taskId, live)
  const current = grants.get(taskId)
  if (current === undefined || !proxies.has(taskId)) {
    return false
  }
  const { connections } = live
  const caHosts = [...new Set([...current.caHosts, ...ruleCaHosts(connections)])]
  await (await sandboxCa()).cover(caHosts)
  applyGrant(taskId, withEndpointHost({ ...current, connections: [...connections], caHosts }, live.endpointHost))
  return writeSandboxEnv(agentPathsOnDisk(taskId).run, connectionEnv(connections))
}

/**
 * Opens the task's proxy for a sandbox or an unsandboxed process another process builds; a
 * running one keeps its grant and only opens or closes its loopback listener as this one says.
 */
export async function openTaskProxy(taskId: string, grant: ProxyGrant): Promise<void> {
  const running = proxies.get(taskId)
  if (running === undefined) {
    await startProxy(taskId, grant)
    return
  }
  await matchLoopback(taskId, await running, grant.loopback === true)
}

/** Where a maintenance sandbox of the agent keeps its own home, /tmp and proxy socket. */
export const maintenanceDirOf = (taskId: string) => agentPathsOnDisk(taskId).maintenance

/** The key connection of a model reach as the proxy applies it, its value asked for each request. */
function keyRules(taskId: string) {
  const key = modelReaches.get(taskId)?.key ?? null
  const value = connectionValueAsk(taskId)
  return key === null
    ? { rules: [], placeholders: [] }
    : { rules: connectionRules([key], value), placeholders: connectionPlaceholders([key], value) }
}

/**
 * Opens the proxy of the agent's maintenance sandbox, which reaches the model provider with the
 * agent's login, or the connection of its OpenAI key, and nothing else: no allowlist, other
 * connection, connector, cloud or ssh. A proxy already open applies the new reach at once.
 */
export async function openModelProxy(taskId: string, model: ModelReach): Promise<void> {
  modelReaches.set(taskId, model)
  const authority = await sandboxCa()
  await authority.cover(model.key === null ? [] : ruleCaHosts([model.key]))
  if (modelProxies.has(taskId)) {
    return
  }
  const run = path.join(maintenanceDirOf(taskId), 'run')
  fs.mkdirSync(run, { recursive: true, mode: 0o700 })
  const machineRefused = refusedReporter(taskId)
  const started = startEgressProxy({
    socketPath: path.join(run, 'proxy.sock'),
    ca: authority,
    ...modelOnly(async () => mint(taskId, { kind: 'claude', login: modelReaches.get(taskId)?.login ?? null })),
    rules: () => keyRules(taskId).rules,
    placeholders: () => keyRules(taskId).placeholders,
    modelHosts: () => {
      const held = modelReaches.get(taskId)
      return held === undefined ? [] : bodyUnread(held)
    },
    onBlocked: journalBlocked(taskId),
    onAllowed: reachedOf(taskId).count,
    onMachineRefused: (host, port, refused) => {
      machineRefused({ host, port, reason: 'machine', class: refused })
    },
    ...(testEgress === null ? {} : { upstream: testEgress.upstream, onRefused: testEgress.refused }),
  })
  modelProxies.set(taskId, started)
  started.catch(() => modelProxies.delete(taskId))
  await started
}

/** Stops a deleted task's proxies and ssh agent and forgets what they held. */
export async function closeTaskProxy(taskId: string): Promise<void> {
  const running = [proxies.get(taskId), modelProxies.get(taskId)]
  proxies.delete(taskId)
  modelProxies.delete(taskId)
  modelReaches.delete(taskId)
  forgetAwsToken(taskId)
  forgetLoopback(taskId)
  access.delete(taskId)
  grants.delete(taskId)
  for (const proxy of running) {
    await proxy?.then(async (open) => open.close()).catch(() => undefined)
  }
  await counters.get(taskId)?.flush()
  counters.delete(taskId)
  await stopSshAgent(taskId)
  await stopSshAgent(mastersAgent(taskId))
  await stopSshMasters(taskId)
}
