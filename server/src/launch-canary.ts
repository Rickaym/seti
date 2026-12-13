import { canaryLine, clip, type CanaryLaunch, type CanaryTrigger, type LaunchCanary, type Task } from '@seti/shared'
import { audit } from './audit.js'
import { binaryPath } from './binaries.js'
import { now as stamp, tasks } from './db.js'
import { errorText } from './error-text.js'
import { midMoveReason } from './root-move-guard.js'
import { movedFromOf } from './root-move-links.js'
import { runInSandbox, type SandboxRun } from './root-move-verify-sandbox.js'
import { working } from './root-move.js'
import { sandboxPolicy } from './store/sandbox.js'
import { inLane } from './task-lane.js'
import { agentTerminals } from './terminal.js'

/** What the canary reads and runs; tests hand in their own. */
export interface CanaryHost {
  /** Starts the runtime in the agent's sandbox as its next turn would get it; null without one. */
  run: SandboxRun
  /** Why this host has no sandbox to start, or null when it has one. */
  unavailable: () => Promise<string | null>
  agents: () => Promise<Task[]>
  /** Why the agent is in use now, so starting its sandbox could cut its work; null when idle. */
  busy: (task: Task) => Promise<string | null>
  /** Agents of one shape get the same sandbox mounts, so one launch stands for them all. */
  shape: (task: Task) => Promise<string>
}

const REASON_MAX = 300

async function sandboxUnavailable(): Promise<string | null> {
  if (process.platform !== 'linux') {
    return 'the agent sandbox needs Linux'
  }
  if (!(await sandboxPolicy.get()).enabled) {
    return 'the sandbox is off in Settings, Sandbox'
  }
  return binaryPath('bwrap') === null ? 'bubblewrap is not installed' : null
}

async function agentBusy(task: Task): Promise<string | null> {
  const busy = working(task) ?? (await midMoveReason(task.id))
  return busy ?? (agentTerminals(task.id).length > 0 ? 'a terminal of it is open' : null)
}

async function agentShape(task: Task): Promise<string> {
  const layout = task.root === null ? 'own folders' : 'root'
  const moved = (await movedFromOf(task)) === undefined ? '' : ' moved'
  return `${task.runtime} ${layout}${moved}${task.host_network ? ' host network' : ''}`
}

const defaultHost: CanaryHost = {
  run: runInSandbox,
  unavailable: sandboxUnavailable,
  agents: async () => tasks.list(),
  busy: agentBusy,
  shape: agentShape,
}

/** The idle sandboxed agents to start: every one asked for, then one of each other shape. */
async function pick(host: CanaryHost, agents: readonly Task[], wanted: readonly string[]): Promise<Task[]> {
  const sandboxed = agents.filter((task) => task.sandbox)
  const order = [
    ...wanted.flatMap((id) => sandboxed.filter((task) => task.id === id)),
    ...sandboxed.filter((task) => !wanted.includes(task.id)),
  ]
  const shapes = new Set<string>()
  const picked: Task[] = []
  for (const task of order) {
    const shape = await host.shape(task)
    if ((shapes.has(shape) && !wanted.includes(task.id)) || (await host.busy(task)) !== null) {
      continue
    }
    shapes.add(shape)
    picked.push(task)
  }
  return picked
}

/** One launch in the agent's sandbox, holding its lane; null when it turned busy or unsandboxed. */
async function launch(task: Task, host: CanaryHost): Promise<CanaryLaunch | null> {
  const entry = (problem: string | null): CanaryLaunch => ({
    task_id: task.id,
    title: task.title,
    runtime: task.runtime,
    problem: problem === null ? null : clip(problem, REASON_MAX),
  })
  try {
    const ran = await inLane(task.id, async () => ((await host.busy(task)) === null ? host.run(task, 'true') : null))
    if (ran === null) {
      return null
    }
    if (ran.start === null) {
      return entry(`the ${task.runtime} program is not installed`)
    }
    const noop = ran.code === 0 ? null : `a no-op in the sandbox exited ${String(ran.code)}`
    return entry(ran.start.problem === null ? noop : `${ran.start.program} ${ran.start.problem}`)
  } catch (e) {
    return entry(errorText(e))
  }
}

/** A canary before its line is written. */
type Found = Omit<LaunchCanary, 'line'>

/** Why nothing started: the agents named run outside the sandbox, or none is idle. */
function nothingStarted(outside: readonly Task[]): string {
  const [only] = outside
  if (only === undefined) {
    return 'no idle sandboxed agent to start'
  }
  const who = outside.length === 1 ? `"${only.title}" runs` : `the ${String(outside.length)} agents named run`
  return `${who} outside the sandbox, so there is no sandbox to start`
}

function verdict(trigger: CanaryTrigger, launches: readonly CanaryLaunch[], outside: readonly Task[]): Found {
  const at = stamp()
  const failed = launches.filter((each) => each.problem !== null)
  const [first] = failed
  if (first !== undefined) {
    const more = failed.length > 1 ? ` (and ${String(failed.length - 1)} more)` : ''
    const reason = `"${first.title}": ${first.problem ?? ''}${more}`
    return { state: 'failed', trigger, at, reason, launches: [...launches] }
  }
  if (launches.length === 0) {
    return { state: 'skipped', trigger, at, reason: nothingStarted(outside), launches: [] }
  }
  return { state: 'passed', trigger, at, reason: null, launches: [...launches] }
}

async function canaryNow(trigger: CanaryTrigger, wanted: readonly string[], host: CanaryHost): Promise<Found> {
  try {
    const unavailable = await host.unavailable()
    if (unavailable !== null) {
      return { state: 'unavailable', trigger, at: stamp(), reason: unavailable, launches: [] }
    }
    const agents = await host.agents()
    const launches: CanaryLaunch[] = []
    for (const task of await pick(host, agents, wanted)) {
      const done = await launch(task, host)
      if (done !== null) {
        launches.push(done)
      }
    }
    const outside = agents.filter((task) => !task.sandbox && wanted.includes(task.id))
    return verdict(trigger, launches, outside)
  } catch (e) {
    return { state: 'failed', trigger, at: stamp(), reason: clip(errorText(e), REASON_MAX), launches: [] }
  }
}

let latest: LaunchCanary | null = null
let inFlight: Promise<LaunchCanary> | null = null

/** The latest finished canary, for health; null until one ran. */
export const lastCanary = (): LaunchCanary | null => latest

async function finish(found: Found): Promise<LaunchCanary> {
  const result = { ...found, line: canaryLine(found) }
  latest = result
  await audit.record({
    actor: 'system',
    kind: 'system.launch_canary',
    subject_type: 'system',
    subject_id: null,
    summary: result.line,
    detail: {
      state: result.state,
      trigger: result.trigger,
      launches: result.launches.map((each) => `${each.task_id}: ${each.problem ?? 'started'}`),
    },
  })
  return result
}

/**
 * Proves agents can start: in the sandbox of every idle agent named and of one idle agent of
 * each other sandbox shape, starts the runtime's program with `--version` as a turn would, with
 * no model call. An agent named that runs outside the sandbox has none to start, which is no
 * failure. A run with no agents named joins one already running; one that names agents waits
 * for it and runs after.
 */
export async function runLaunchCanary(
  trigger: CanaryTrigger,
  wanted: readonly string[] = [],
  host: CanaryHost = defaultHost,
): Promise<LaunchCanary> {
  if (inFlight !== null && wanted.length === 0) {
    return inFlight
  }
  const before = inFlight ?? Promise.resolve(null)
  const run = before.then(
    async () => finish(await canaryNow(trigger, wanted, host)),
    async () => finish(await canaryNow(trigger, wanted, host)),
  )
  inFlight = run
  const clear = () => {
    if (inFlight === run) {
      inFlight = null
    }
  }
  run.then(clear, clear)
  return run
}
