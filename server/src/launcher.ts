import { spawn, type ChildProcess } from 'node:child_process'
import type { Readable, Writable } from 'node:stream'
import type { Task } from '@seti/shared'
import { hostRootEnv } from './agent-root.js'
import { connectionEnv } from './egress-connections.js'
import { hostProxyEnv } from './host-proxy.js'
import type { LaunchPlan } from './launch-plan.js'
import { launch, scopeHost, type ScopeKind, type ScopePlan } from './memory-scope.js'
import type { Maintenance } from './sandbox-mounts.js'
import type { SandboxDirs } from './sandbox-own-dirs.js'
import { agentEnv, sandboxContext } from './session-options.js'
import { taskSandbox, type TaskSandbox } from './task-sandbox.js'

/** A process a launcher started, with the pipes its runtime talks over. */
type LaunchedProcess = ChildProcess & { stdin: Writable; stdout: Readable }

/** What a runtime asks to start: its program, arguments, folder and environment. */
interface LaunchRequest {
  command: string
  args: string[]
  cwd?: string
  env: Record<string, string | undefined>
  signal: AbortSignal
}

/** Starts a runtime's process where Seti holds it. */
type Spawn = (request: LaunchRequest) => LaunchedProcess

/** How Seti starts a task's runtime process: its environment, and where it runs. */
export interface Launcher {
  readonly sandboxed: boolean
  /** The environment the process starts with, before the runtime adds its own. */
  readonly env: Record<string, string>
  /** Starts the process in the sandbox or memory scope; absent, the runtime starts it itself. */
  readonly spawn?: Spawn
  /** The sandbox's own home and /tmp, which the shell guard treats as the agent's. */
  readonly sandboxDirs?: SandboxDirs
}

const hasPipes = (child: ChildProcess): child is LaunchedProcess => child.stdin !== null && child.stdout !== null

const STDERR_TAIL = 4000

/** Drains stderr, which a runtime never reads from a process it did not start, and logs its end. */
function piped(child: ChildProcess, label: 'sandbox' | 'scope', taskId: string): LaunchedProcess {
  if (!hasPipes(child)) {
    throw new Error(`The ${label === 'sandbox' ? 'sandboxed' : 'scoped'} runtime process has no stdio pipes`)
  }
  let tail = ''
  child.stderr?.on('data', (chunk: Buffer) => {
    tail = `${tail}${chunk.toString('utf8')}`.slice(-STDERR_TAIL)
  })
  child.on('exit', (code) => {
    if (code !== null && code !== 0 && tail.trim() !== '') {
      process.stderr.write(`${label}: the runtime of task ${taskId} exited with ${String(code)}: ${tail.trim()}\n`)
    }
  })
  return child
}

/** Runs a runtime's process in the sandbox, in a scope held to its memory cap if any. */
export const spawnInSandbox =
  (sandbox: TaskSandbox, taskId: string, scope: ScopePlan | null = null): Spawn =>
  (request) =>
    piped(
      sandbox.spawn(request.command, request.args, { env: request.env, signal: request.signal, scope }),
      'sandbox',
      taskId,
    )

/** Runs a runtime's process on the host in a scope held to the task's memory cap. */
const spawnInScope =
  (scope: ScopePlan): Spawn =>
  (request) =>
    piped(
      launch(scope, request.command, request.args, (command, args) =>
        spawn(command, args, {
          cwd: request.cwd,
          env: { ...request.env, XDG_RUNTIME_DIR: scope.host.runtimeDir },
          stdio: ['pipe', 'pipe', 'pipe'],
          signal: request.signal,
        }),
      ),
      'scope',
      scope.taskId,
    )

/** The scope a process of the task starts in, held to the plan's caps, where the host has scopes. */
async function scopeFrom(taskId: string, kind: ScopeKind, plan: LaunchPlan): Promise<ScopePlan | null> {
  const host = await scopeHost()
  return host === null ? null : { host, taskId, kind, cap: plan.memory, cpu: plan.cpu }
}

/**
 * Where a maintenance session of the task starts: a sandbox of its own that reads the agent's
 * folders and writes only its memory folder and the folders named writable, or for a bare
 * session none of them, in a dream scope; null unsandboxed.
 */
export async function maintenanceLauncher(
  task: Task,
  maintenance: Maintenance,
  plan: LaunchPlan,
): Promise<Launcher | null> {
  if (plan.sandbox === null) {
    return null
  }
  const scope = await scopeFrom(task.id, 'dream', plan)
  const sandbox = await taskSandbox(task, {
    ctx: sandboxContext(),
    plan: plan.sandbox,
    memory: scope?.cap ?? null,
    maintenance,
  })
  return { sandboxed: true, env: sandbox.env, spawn: spawnInSandbox(sandbox, task.id, scope) }
}

/**
 * The task's sandbox as its plan describes it, or null when it runs unsandboxed. Only the agent's
 * own session, which starts while it is idle, restarts its container engine for an access change.
 */
export async function sandboxFrom(task: Task, plan: LaunchPlan, ownSession = false): Promise<TaskSandbox | null> {
  if (plan.sandbox === null) {
    return null
  }
  const memory = (await scopeFrom(task.id, 'agent', plan))?.cap ?? null
  return taskSandbox(task, { ctx: sandboxContext(), plan: plan.sandbox, memory, restartsEngine: ownSession })
}

/**
 * Where a task's process starts, as its plan says: in its sandbox, else on the host in the scope
 * of its kind, with the task's connections in its environment when asked, and pointed at its
 * proxy when Seti's proxy is on for it.
 */
export async function launcherFrom(
  task: Task,
  kind: ScopeKind,
  connections: boolean,
  plan: LaunchPlan,
): Promise<Launcher> {
  const sandbox = await sandboxFrom(task, plan, kind === 'agent')
  const scope = await scopeFrom(task.id, kind, plan)
  if (sandbox !== null) {
    return {
      sandboxed: true,
      env: sandbox.env,
      spawn: spawnInSandbox(sandbox, task.id, scope),
      sandboxDirs: sandbox.dirs,
    }
  }
  const env = { ...agentEnv(scope?.cap ?? null), ...hostRootEnv(task), ...(await hostProxyEnv(task.id, plan)) }
  return {
    sandboxed: false,
    env: connections ? { ...env, ...connectionEnv(plan.grant.connections) } : env,
    ...(scope === null ? {} : { spawn: spawnInScope(scope) }),
  }
}
