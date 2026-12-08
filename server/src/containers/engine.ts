import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { DOCKER_UNAVAILABLE } from '@seti/shared'
import { findBinary } from '../binaries.js'
import { WARNING_FREE_SHARE } from '../disk-trend.js'
import { errorText } from '../error-text.js'
import { launch, type ScopePlan } from '../memory-scope.js'
import { mountArgs } from '../sandbox-bwrap.js'
import type { Mount } from '../sandbox-mounts.js'
import { setAgentSlice } from '../scope-slices.js'
import { watchBudget } from './budget.js'
import { agentSliceUnit, endSliceUnit, startSliceUnit } from './cgroup.js'
import { engineHost, type EngineHost } from './prereqs.js'
import { descendantNamed, runsAs } from './procs.js'
import { BLOCKED_USERNS, mapRange, removeInRange, repairOwnership } from './range.js'
import {
  CGROUP_LAUNCHER,
  CGROUP_SLOT,
  ENGINE_PRIVATE,
  ENGINE_STAGE,
  ENGINE_TMP,
  engineDataDir,
  ROOT_STAGE,
} from './scripts.js'
import { claimSlice, heldSlice, releaseSlice } from './slices.js'

const READY_MS = 30_000
const POLL_MS = 100
const STOP_MS = 10_000
const PROXY = 'http://127.0.0.1:3128'

/** What an agent's engine starts from: its sandbox's folders, mounts and scope. */
export interface EngineSpec {
  taskId: string
  /** The agent's sandbox folder on the host, whose home and tmp the sandbox mounts. */
  dir: string
  /** The home path inside the sandbox. */
  home: string
  /** The agent's sandbox mounts, so the engine sees exactly what the agent sees. */
  mounts: readonly Mount[]
  /** The engine's own scope, delegated, held to the agent's caps. */
  scope: ScopePlan
}

interface Engine {
  child: ChildProcess
  /** A process in the engine's first user namespace, which the agent's sandboxes start from. */
  root: number
  dockerd: number
  /** The view it started with; a sandbox with another view restarts it. */
  view: string
  stopWatch: () => void
}

/** Where an agent's sandbox joins its engine: the first user namespace and the engine's network. */
export interface EngineTarget {
  user: number
  net: number
}

const engines = new Map<string, Engine>()
const starting = new Map<string, Promise<EngineTarget>>()

/** The engine's folders on the host: its run state in the agent's /tmp and its storage. */
export const engineDirs = (dir: string) => ({
  tmp: path.join(dir, 'tmp', path.basename(ENGINE_TMP)),
  data: path.join(dir, 'home', engineDataDir('').replace(/^\//, '')),
})

function hostOrThrow(): EngineHost {
  const { missing, host } = engineHost()
  if (missing !== null) {
    throw new Error(`The agent's Docker cannot start: ${DOCKER_UNAVAILABLE[missing]}.`)
  }
  return host
}

/** The engine's outer bwrap: the user's range, the agent's mounts, and the engine's own parts. */
function outerArgs(spec: EngineSpec): string[] {
  const bwrap = findBinary('bwrap')
  const tools = {
    mount: findBinary('mount'),
    ip: findBinary('ip'),
    socat: findBinary('socat'),
    setpriv: findBinary('setpriv'),
    dockerd: findBinary('dockerd'),
  }
  const env = { HOME: spec.home, PATH: process.env.PATH ?? '', HTTPS_PROXY: PROXY, HTTP_PROXY: PROXY }
  return [
    bwrap,
    ...BLOCKED_USERNS,
    ...['--cap-add', 'CAP_SETUID', '--cap-add', 'CAP_SETGID', '--cap-add', 'CAP_SETFCAP'],
    ...['--unshare-pid', '--unshare-ipc', '--unshare-uts', '--hostname', 'seti-engine', '--die-with-parent'],
    ...['--clearenv', ...Object.entries(env).flatMap(([key, value]) => ['--setenv', key, value])],
    ...['--setenv', 'NO_PROXY', 'localhost,127.0.0.1,::1', '--proc', '/proc', '--dev', '/dev'],
    ...spec.mounts.flatMap(mountArgs),
    ...['--ro-bind', '/sys', '/sys', '--bind', CGROUP_SLOT, '/sys/fs/cgroup', '--tmpfs', ENGINE_PRIVATE],
    ...['--chdir', '/', '--', '/bin/sh', '-c', ROOT_STAGE(bwrap), 'seti-engine'],
    ENGINE_STAGE(tools, spec.home),
    '65536',
  ]
}

const logTail = (log: string) =>
  fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').slice(-3).join(' | ').slice(0, 400) : ''

async function waitReady(child: ChildProcess, socket: string, log: string): Promise<{ root: number; dockerd: number }> {
  const deadline = Date.now() + READY_MS
  while (Date.now() < deadline && child.exitCode === null) {
    const dockerd = child.pid === undefined ? null : await descendantNamed(child.pid, 'dockerd')
    const root = child.pid === undefined ? null : await descendantNamed(child.pid, 'sh')
    if (dockerd !== null && root !== null && fs.existsSync(socket)) {
      return { root, dockerd }
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS))
  }
  throw new Error(`The agent's container engine did not start: ${logTail(log)}`)
}

/** The folders the agent can write, which its containers can reach and Seti gives back. */
const writableOf = (mounts: readonly Mount[]) => mounts.flatMap((mount) => (mount.kind === 'bind' ? [mount.src] : []))

/** Refuses to start on a disk with less free space than Seti's own warning level. */
function checkDisk(dir: string): void {
  const stats = fs.statfsSync(dir)
  if (stats.bavail < stats.blocks * WARNING_FREE_SHARE) {
    const percent = String(Math.round(100 * WARNING_FREE_SHARE))
    throw new Error(`the disk that holds its storage has under ${percent} percent free`)
  }
}

async function start(spec: EngineSpec): Promise<EngineTarget> {
  const host = hostOrThrow()
  const dirs = engineDirs(spec.dir)
  const slice = claimSlice(host, spec.taskId, writableOf(spec.mounts))
  await removeInRange({ host, slice }, fs.existsSync(dirs.tmp) ? [dirs.tmp] : [])
  fs.mkdirSync(dirs.tmp, { recursive: true, mode: 0o700 })
  checkDisk(spec.dir)
  const log = path.join(dirs.tmp, 'engine.log')
  const out = fs.openSync(log, 'a', 0o600)
  const env = { PATH: process.env.PATH ?? '', XDG_RUNTIME_DIR: spec.scope.host.runtimeDir }
  const args = ['-c', `unset XDG_RUNTIME_DIR\n${CGROUP_LAUNCHER}`, 'seti-engine', ...outerArgs(spec)]
  await startSliceUnit(spec.scope)
  setAgentSlice(spec.taskId, agentSliceUnit(spec.taskId))
  const child = launch({ ...spec.scope, extra: ['Delegate=yes'] }, '/bin/sh', args, (file, fileArgs) =>
    spawn(file, fileArgs, { env, stdio: ['ignore', out, out, 'pipe', 'pipe'] }),
  )
  fs.closeSync(out)
  child.once('exit', () => {
    if (engines.get(spec.taskId)?.child === child) {
      engines.get(spec.taskId)?.stopWatch()
      engines.delete(spec.taskId)
    }
  })
  try {
    await mapRange(child, host, slice)
    const ready = await waitReady(child, path.join(dirs.tmp, 'docker.sock'), log)
    const stopWatch = watchBudget({ dir: spec.dir, socket: path.join(dirs.tmp, 'docker.sock'), log }, (why) => {
      fs.appendFileSync(log, `Seti stopped the engine: ${why}\n`)
      child.kill('SIGTERM')
    })
    engines.set(spec.taskId, { child, ...ready, view: JSON.stringify(spec.mounts), stopWatch })
    return { user: ready.root, net: ready.dockerd }
  } catch (e) {
    child.kill('SIGTERM')
    throw new Error(`${errorText(e)} ${logTail(log)}`.trim(), { cause: e })
  }
}

/** Where the agent's sandboxes join its running engine, or null. */
export function engineTarget(taskId: string): EngineTarget | null {
  const engine = engines.get(taskId)
  if (engine === undefined || !runsAs(engine.dockerd, 'dockerd') || !runsAs(engine.root, 'sh')) {
    return null
  }
  return { user: engine.root, net: engine.dockerd }
}

async function stop(engine: Engine): Promise<void> {
  engine.stopWatch()
  if (engine.child.exitCode !== null || engine.child.signalCode !== null) {
    return
  }
  const exited = new Promise((resolve) => engine.child.once('exit', resolve))
  engine.child.kill('SIGTERM')
  await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, STOP_MS))])
}

/**
 * Starts the agent's engine unless it runs with this view. One started with another view, such as
 * before the user narrowed the agent's access, stops first with its containers; storage stays.
 */
export async function ensureEngine(spec: EngineSpec): Promise<EngineTarget> {
  const running = engineTarget(spec.taskId)
  const engine = engines.get(spec.taskId)
  if (running !== null && engine?.view === JSON.stringify(spec.mounts)) {
    return running
  }
  if (engine !== undefined) {
    engines.delete(spec.taskId)
    await stop(engine)
  }
  const pending = starting.get(spec.taskId) ?? start(spec)
  starting.set(spec.taskId, pending)
  try {
    return await pending
  } finally {
    starting.delete(spec.taskId)
  }
}

/**
 * Stops the agent's engine, which takes its containers with it, gives the user back every entry
 * its containers handed to the agent's ids in the folders it could write, removes its storage and
 * frees its id slice.
 */
export async function endEngine(taskId: string, dir: string): Promise<void> {
  const engine = engines.get(taskId)
  engines.delete(taskId)
  if (engine !== undefined) {
    await stop(engine)
  }
  setAgentSlice(taskId, null)
  await endSliceUnit(taskId)
  const { host } = engineHost()
  const held = host === null ? null : heldSlice(host, taskId)
  if (host === null || held === null) {
    return
  }
  const range = { host, slice: held.slice }
  await repairOwnership(range, held.writable)
  const { tmp, data } = engineDirs(dir)
  await removeInRange(
    range,
    [tmp, data].filter((each) => fs.existsSync(each)),
  )
  releaseSlice(host, taskId)
}

/** Gives the user back what the agent's containers took in its folders, while Docker stays on. */
export async function repairAgentFolders(taskId: string): Promise<void> {
  const { host } = engineHost()
  const held = host === null ? null : heldSlice(host, taskId)
  if (host !== null && held !== null) {
    await repairOwnership({ host, slice: held.slice }, held.writable)
  }
}
