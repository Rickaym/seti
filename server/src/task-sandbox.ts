import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { type MemoryCap, type Task, AWS_CREDENTIALS_PATH } from '@seti/shared'
import { agentPathsOnDisk } from './agent-paths.js'
import { ownInRoot } from './agent-root.js'
import { findBinary } from './binaries.js'
import { CONNECTOR_SCOPE } from './claude-login-file.js'
import { AGENTS_ROOT, CLAUDE_HOME, SCRATCH_ROOT, SETI_HOME, WORKTREE_ROOT } from './config.js'
import { connectionEnv } from './egress-connections.js'
import { SANDBOX_SHIMS, shimmedPath } from './git-shim.js'
import type { SandboxPlan, SshPlan } from './launch-plan.js'
import { launch, type ScopePlan } from './memory-scope.js'
import { memoryEnv } from './node-heap.js'
import { sandboxPassedEnv } from './passed-env.js'
import { modelProxyHere, proxyAwsToken, proxyGone, proxyHere, sshAgentHere } from './proxy-owner.js'
import { GEMINI_KEY_ENV } from './runtimes/gemini/launch.js'
import { awsToken } from './sandbox-aws-token.js'
import { bwrapArgs } from './sandbox-bwrap.js'
import { CODEX_DIR, MODEL_KEY_ENV } from './sandbox-codex.js'
import { DOCKER_ENV, endSandboxEngine, engineEntry, sandboxDocker } from './sandbox-docker.js'
import { SANDBOX_ENV_FILE, writeSandboxEnv } from './sandbox-env-file.js'
import { gitEnv } from './sandbox-git.js'
import { homeInside, SANDBOX_SSH_AGENT } from './sandbox-home.js'
import { landlockFor, landlockInit } from './sandbox-landlock.js'
import { SANDBOX_CA, SANDBOX_RUN, sandboxMounts, type Maintenance, type SandboxLayout } from './sandbox-mounts.js'
import { sandboxBrowserDb } from './sandbox-nssdb.js'
import { sandboxDirs, type SandboxDirs } from './sandbox-own-dirs.js'
import {
  prepareDirs,
  prepareRuntime,
  prepareWork,
  SANDBOX_TOOL_SHELL,
  sandboxFolders,
  workOf,
} from './sandbox-prepare.js'
import { sandboxFilter, withFilter } from './sandbox-seccomp.js'
import { prepareSandboxSsh } from './sandbox-ssh-files.js'
import { sandboxView } from './sandbox-view.js'
import { homeExcluded, type SandboxContext, sandboxHiddenPaths } from './sandbox.js'
import { SSH_AGENT_SOCKET, stopSshAgent } from './ssh-agent.js'
import { loopbackUrl, readLoopback, type LoopbackAt } from './task-loopback.js'
import { closeTaskProxy, openModelProxy, openTaskSsh, sandboxCaPublic, startProxy } from './task-proxy.js'
import { toolShellEnv } from './tool-shell.js'

/** The loopback port inside a sandbox where socat hands connections to the task's proxy socket. */
const PROXY_PORT = 3128
const PROXY_URL = `http://127.0.0.1:${String(PROXY_PORT)}`

/** What sandboxed processes hold instead of credentials; the proxy swaps in the real ones. */
export const CLAUDE_PLACEHOLDER = 'sk-ant-oat01-seti-sandbox-placeholder'
export const GITHUB_PLACEHOLDER = 'seti-sandbox-placeholder'

const portHex = PROXY_PORT.toString(16).toUpperCase().padStart(4, '0')

/**
 * Bridges the in-sandbox proxy port to the task's socket, waits until it listens, then runs the
 * command. socat dies with the command, else bwrap's init would wait for it and keep the sandbox.
 * In the network of the agent's container engine, the engine's bridge already listens; on Host
 * network the proxy's own loopback listener stands in for the bridge.
 */
const initScript = (setpriv: string, socat: string, bridged: boolean) =>
  !bridged
    ? 'exec "$@"'
    : [
        `${setpriv} --pdeathsig KILL ${socat} TCP-LISTEN:${String(PROXY_PORT)},bind=127.0.0.1,fork,reuseaddr ` +
          `UNIX-CONNECT:${SANDBOX_RUN}/proxy.sock 2>/dev/null &`,
        'i=0',
        `while [ $i -lt 500 ] && ! grep -q ' 0100007F:${portHex} 00000000:0000 0A' /proc/net/tcp; do`,
        '  sleep 0.01; i=$((i+1))',
        'done',
        'exec "$@"',
      ].join('\n')

interface Start {
  /** On Host network, the Python that applies Landlock before the command. */
  python: string | null
  setpriv: string
  socat: string
  bridged: boolean
}

/** What bwrap runs first: Landlock's step on Host network, else the script that bridges the proxy. */
const initFor = (program: string, start: Start): string[] =>
  start.python === null
    ? ['--', '/bin/sh', '-c', initScript(start.setpriv, start.socat, start.bridged), 'seti', program]
    : landlockInit(start.python, program)

export interface SandboxEnvOptions {
  github: boolean
  /** The host login may reach claude.ai connectors, so Claude Code inside should load them. */
  connectors: boolean
  /** The task's AWS credentials endpoint token and region, when it has AWS on. */
  aws?: { token: string; region: string } | null
  /** The task has ssh hosts, so ssh inside talks to Seti's agent. */
  ssh?: boolean
  /** The memory cap that holds the agent's process tree, when the host enforces one. */
  memory?: MemoryCap | null
  /** Connection variables and the placeholders they hold, which the proxy swaps on their hosts. */
  connections?: Readonly<Record<string, string>>
  /** A Codex agent: its runtime's home, and the connection variable that holds its OpenAI key. */
  codex?: { modelKey: string | null }
  /** A Gemini agent: the connection variable that holds its Gemini API key. */
  gemini?: { modelKey: string | null }
  /** On Host network: the proxy's loopback listener and its token, in place of the bridge. */
  loopback?: LoopbackAt | null
}

/** Where its processes send HTTP: the bridge in its own network, or the listener on loopback. */
const proxyUrl = (options: SandboxEnvOptions) =>
  options.loopback === undefined || options.loopback === null ? PROXY_URL : loopbackUrl(options.loopback)

/** Where AWS tools fetch credentials, which carry a token of their own, so the URL holds none. */
const awsUrl = (options: SandboxEnvOptions) =>
  options.loopback === undefined || options.loopback === null
    ? PROXY_URL
    : `http://127.0.0.1:${String(options.loopback.port)}`

/** The placeholder of the connection variable that holds the agent's model key, if it has one. */
const keyPlaceholder = (options: SandboxEnvOptions, modelKey: string | null) =>
  modelKey === null ? undefined : options.connections?.[modelKey]

/** Claude Code's model settings, or a Codex or Gemini agent's home and its key's placeholder. */
function runtimeEnv(home: string, options: SandboxEnvOptions): Record<string, string> {
  if (options.gemini !== undefined) {
    const placeholder = keyPlaceholder(options, options.gemini.modelKey)
    return placeholder === undefined ? {} : { [GEMINI_KEY_ENV]: placeholder }
  }
  if (options.codex === undefined) {
    // On Host network Claude's calls take the proxy as a proxy, which signs them on its hosts.
    const base = options.loopback === undefined || options.loopback === null ? { ANTHROPIC_BASE_URL: PROXY_URL } : {}
    return {
      ...base,
      CLAUDE_CODE_OAUTH_TOKEN: CLAUDE_PLACEHOLDER,
      ...(options.connectors ? { CLAUDE_CODE_OAUTH_SCOPES: `user:inference ${CONNECTOR_SCOPE}` } : {}),
    }
  }
  const placeholder = keyPlaceholder(options, options.codex.modelKey)
  return {
    CODEX_HOME: path.join(home, CODEX_DIR),
    ...(placeholder === undefined ? {} : { [MODEL_KEY_ENV]: placeholder }),
  }
}

/**
 * AWS tools inside fetch the set's role's credentials from the proxy, never from EC2; on Host
 * network, where the machine's role answers on its metadata address, none falls back to it.
 */
function awsEnv(options: SandboxEnvOptions): Record<string, string> {
  const { aws } = options
  if (aws === undefined || aws === null) {
    return options.loopback === undefined || options.loopback === null ? {} : { AWS_EC2_METADATA_DISABLED: 'true' }
  }
  return {
    AWS_CONTAINER_CREDENTIALS_FULL_URI: `${awsUrl(options)}${AWS_CREDENTIALS_PATH}`,
    AWS_CONTAINER_AUTHORIZATION_TOKEN: aws.token,
    AWS_REGION: aws.region,
    AWS_DEFAULT_REGION: aws.region,
    AWS_EC2_METADATA_DISABLED: 'true',
  }
}

/** The environment every process of a sandbox starts with. */
export function sandboxEnv(
  source: Readonly<Record<string, string | undefined>>,
  home: string,
  options: SandboxEnvOptions,
): Record<string, string> {
  const env = sandboxPassedEnv(source)
  const user = os.userInfo().username
  const bundle = `${SANDBOX_CA}/bundle.pem`
  const proxy = proxyUrl(options)
  return {
    ...env,
    ...options.connections,
    PATH: shimmedPath(SANDBOX_SHIMS, env.PATH),
    HOME: home,
    USER: user,
    LOGNAME: user,
    SHELL: '/bin/bash',
    TMPDIR: '/tmp',
    SETI_SANDBOX: '1',
    BASH_ENV: SANDBOX_ENV_FILE,
    ...runtimeEnv(home, options),
    HTTPS_PROXY: proxy,
    HTTP_PROXY: proxy,
    https_proxy: proxy,
    http_proxy: proxy,
    NO_PROXY: 'localhost,127.0.0.1,::1',
    no_proxy: 'localhost,127.0.0.1,::1',
    NODE_USE_ENV_PROXY: '1',
    ...memoryEnv(undefined, options.memory ?? null),
    ...(options.memory === undefined || options.memory === null ? {} : toolShellEnv(SANDBOX_TOOL_SHELL)),
    NODE_EXTRA_CA_CERTS: `${SANDBOX_CA}/ca.pem`,
    SSL_CERT_FILE: bundle,
    GIT_SSL_CAINFO: bundle,
    CURL_CA_BUNDLE: bundle,
    REQUESTS_CA_BUNDLE: bundle,
    GH_PROMPT_DISABLED: '1',
    ...(options.github ? { GH_TOKEN: GITHUB_PLACEHOLDER } : {}),
    ...awsEnv(options),
    ...(options.ssh === true ? { SSH_AUTH_SOCK: `${SANDBOX_SSH_AGENT}/${SSH_AGENT_SOCKET}` } : {}),
    ...gitEnv(),
  }
}

/** The host directory a task's sandbox sees as /tmp. */
export const sandboxTmpDir = (taskId: string) => agentPathsOnDisk(taskId).tmp

/** Stops a task's proxy and ssh-agent, as when it is archived; its next session starts them again. */
export async function stopTaskSandbox(taskId: string): Promise<void> {
  await proxyGone(taskId, async () => closeTaskProxy(taskId))
}

/** Stops a deleted task's proxy and removes its sandbox state; a root goes with its folders. */
export async function removeTaskSandbox(taskId: string): Promise<void> {
  await stopTaskSandbox(taskId)
  const folders = agentPathsOnDisk(taskId)
  await endSandboxEngine(taskId, folders)
  if (folders.root === null) {
    fs.rmSync(folders.state, { recursive: true, force: true })
  }
}

interface SpawnInSandbox {
  signal?: AbortSignal
  detached?: boolean
  env?: Readonly<Record<string, string | undefined>>
  stdin?: 'pipe' | 'ignore'
  /** Runs the sandbox in a systemd scope held to the task's memory cap. */
  scope?: ScopePlan | null
}

interface SandboxCommandOptions {
  env?: Readonly<Record<string, string | undefined>>
  /** Runs it through a systemd scope, so the sandbox never sees the user bus. */
  scope?: ScopePlan | null
  /** Keeps the caller's pseudo-terminal as the controlling terminal inside. */
  interactive?: boolean
}

/** The program, arguments and environment that run a command in the sandbox. */
interface SandboxCommand {
  program: string
  args: string[]
  env: Record<string, string | undefined>
}

export interface TaskSandbox {
  env: Record<string, string>
  spawn: (command: string, args: readonly string[], options?: SpawnInSandbox) => ChildProcess
  /** What `spawn` runs, for a caller that starts the process itself, such as in a pseudo-terminal. */
  command: (command: string, args: readonly string[], options?: SandboxCommandOptions) => SandboxCommand
  /** Its private home and /tmp and what is mounted over them, as it starts. */
  dirs: SandboxDirs
}

export interface SandboxRequest {
  ctx: SandboxContext
  /** What the control plane read for the sandbox; the sandbox reads nothing else. */
  plan: SandboxPlan
  /** The memory cap that holds the task's process trees, when the host enforces one. */
  memory?: MemoryCap | null
  /**
   * A maintenance session, such as a dream: its work folders read-only but its memory folder and
   * these, its own home and /tmp, and egress to the model provider only, with no credential but
   * the agent's Claude login.
   */
  maintenance?: Maintenance
  /** Restarts the agent's container engine when its access changed; other sandboxes join it. */
  restartsEngine?: boolean
}

/** Where a sandbox starts from on the host, and whether it has a network of its own. */
interface ReachAt {
  dir: string
  home: string
  socat: string
  network: SandboxPlan['network']
}

/**
 * The task's ssh files and agent for its usable hosts; none, and no agent, without any. Host
 * network plans none, since only the proxy holds ssh to the agent's hosts.
 */
async function sandboxSsh(taskId: string, plan: SshPlan | null, at: ReachAt) {
  if (plan === null) {
    await stopSshAgent(taskId)
    return null
  }
  const proxy = { socat: at.socat, port: PROXY_PORT }
  const ssh = prepareSandboxSsh({ taskDir: at.dir, home: at.home, proxy, plan })
  await sshAgentHere(taskId, async () => openTaskSsh(taskId))
  return ssh
}

interface Reach {
  ssh: { dir: string; agentDir: string } | null
  options: SandboxEnvOptions
}

/** On Host network, where the agent's proxy listens on loopback; null in its own network. */
function hostListener(taskId: string, network: SandboxPlan['network']): LoopbackAt | null {
  if (network === 'own') {
    return null
  }
  const at = readLoopback(taskId)
  if (at === null) {
    throw new Error("Seti's proxy for this agent did not open on loopback, which Host network needs; try again")
  }
  return at
}

/** The agent's proxy, ssh and environment as its plan grants them. */
async function grantedReach(task: Task, request: SandboxRequest, at: ReachAt) {
  const { plan } = request
  await proxyHere(task.id, plan.grant, async () => startProxy(task.id, plan.grant))
  const loopback = hostListener(task.id, at.network)
  const ssh = await sandboxSsh(task.id, plan.ssh, at)
  const options: SandboxEnvOptions = {
    github: plan.github,
    connectors: plan.connectors,
    aws:
      plan.aws === null
        ? null
        : { token: await proxyAwsToken(task.id, () => awsToken(task.id)), region: plan.aws.region },
    ssh: ssh !== null,
    memory: request.memory ?? null,
    connections: connectionEnv(plan.grant.connections),
    ...(plan.codex === undefined ? {} : { codex: plan.codex }),
    ...(plan.gemini === undefined ? {} : { gemini: plan.gemini }),
    loopback,
  }
  return { ssh, options }
}

/**
 * A maintenance session's reach: the model provider through its own proxy, and nothing else. A
 * Codex plan's provider is OpenAI, reached with the connection that carries the agent's key.
 */
async function modelReach(task: Task, request: SandboxRequest): Promise<Reach> {
  const { grant, codex } = request.plan
  const key = codex === undefined ? null : (grant.connections.find((each) => each.env === codex.modelKey) ?? null)
  const reach = { login: grant.login, key, modelHosts: grant.modelHosts, endpointHost: grant.endpointHost }
  await modelProxyHere(task.id, reach, async () => openModelProxy(task.id, reach))
  const own = { github: false, connectors: false, memory: request.memory ?? null }
  if (codex === undefined) {
    return { ssh: null, options: own }
  }
  return { ssh: null, options: { ...own, codex, connections: connectionEnv(key === null ? [] : [key]) } }
}

/**
 * Prepares a task's sandbox: its state directories, filtered Claude Code config and egress
 * proxy. Throws when a sandbox tool is missing or a task directory cannot be mounted.
 */
export async function taskSandbox(task: Task, request: SandboxRequest): Promise<TaskSandbox> {
  const bwrap = findBinary('bwrap')
  const socat = findBinary('socat')
  const setpriv = findBinary('setpriv')
  const envBinary = findBinary('env')
  const { ctx, plan } = request
  const { policy } = plan
  const maintenance = request.maintenance
  const folders = sandboxFolders(task, maintenance)
  const { dir } = folders
  const { readDirs, ...work } = workOf(task, maintenance)
  const network = maintenance === undefined ? plan.network : 'own'

  const layout: SandboxLayout = {
    home: ctx.home,
    setiHome: SETI_HOME,
    worktreeRoot: WORKTREE_ROOT,
    claudeHome: CLAUDE_HOME,
    taskDir: dir,
    ...work,
    ownRoot: folders.rw ?? SCRATCH_ROOT,
    ...(folders.rw === undefined ? {} : { rw: folders.rw }),
    agents: { root: AGENTS_ROOT, own: ownInRoot(task) },
    readOnly: [...plan.readOnly, ...readDirs],
    caDir: '',
    systemBundle: null,
    browserDb: null,
    hidden: sandboxHiddenPaths(policy, ctx),
    excluded: homeExcluded(ctx),
    pathEnv: process.env.PATH ?? '',
    sessionId: maintenance === undefined ? task.session_id : null,
    network,
    ...(maintenance === undefined ? {} : { maintenance }),
    ...(plan.codex === undefined ? {} : { codex: true }),
    ...(plan.gemini === undefined ? {} : { gemini: true }),
    ...(plan.movedFrom === undefined || folders.rw === undefined ? {} : { movedFrom: plan.movedFrom }),
  }
  prepareWork(layout, readDirs)
  prepareDirs(task, folders)
  prepareRuntime(task, plan, layout, folders)
  const reach =
    maintenance === undefined
      ? await grantedReach(task, request, { dir, home: ctx.home, socat, network })
      : await modelReach(task, request)
  const authority = await sandboxCaPublic()
  const { publicDir: caDir, systemBundle } = authority
  const browserDb = sandboxBrowserDb(authority.browserDb, dir)
  const ready = { ...layout, caDir, systemBundle, browserDb, ssh: reach.ssh }
  writeSandboxEnv(path.join(dir, 'run'), reach.options.connections ?? {})
  const view = await sandboxView(ready)
  const engine = await sandboxDocker(task, request, ready, { mounts: sandboxMounts(ready, view), readDirs })
  const env = { ...sandboxEnv(process.env, homeInside(layout), reach.options), ...(engine === null ? {} : DOCKER_ENV) }
  const ownNetwork = engine === null && network === 'own'
  const filter = sandboxFilter(network, path.join(SETI_HOME, 'run'))
  const start = { python: landlockFor(network), setpriv, socat, bridged: ownNetwork }
  const command = (program: string, args: readonly string[], options: SandboxCommandOptions = {}) => {
    const mounts = sandboxMounts(ready, view, path.isAbsolute(program) ? [program] : [])
    const init = initFor(program, start)
    const own = bwrapArgs(mounts, layout.cwd, options.interactive === true, ownNetwork)
    const entry = withFilter(engineEntry(task.id, engine, bwrap), filter)
    const [first = bwrap, ...rest] = [...entry, ...own, ...init, ...args]
    const scope = options.scope ?? null
    const base = options.env ?? env
    if (scope === null) {
      return { program: first, args: rest, env: { ...base } }
    }
    // systemd-run needs the user bus; the sandbox never sees where it is.
    return {
      program: envBinary,
      args: ['-u', 'XDG_RUNTIME_DIR', first, ...rest],
      env: { ...base, XDG_RUNTIME_DIR: scope.host.runtimeDir },
    }
  }
  return {
    env,
    command,
    dirs: sandboxDirs(sandboxMounts(ready, view), layout),
    spawn: (program, args, options = {}) => {
      const run = command(program, args, options)
      return launch(options.scope ?? null, run.program, run.args, (file, fileArgs) =>
        spawn(file, fileArgs, {
          env: run.env,
          stdio: [options.stdin ?? 'pipe', 'pipe', 'pipe'],
          ...(options.signal === undefined ? {} : { signal: options.signal }),
          detached: options.detached === true,
        }),
      )
    },
  }
}
