import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { DOCKER_UNAVAILABLE } from '@seti/shared'
import { findBinary } from '../binaries.js'
import { errorText } from '../error-text.js'
import { launch, type ScopePlan } from '../memory-scope.js'
import { mountArgs } from '../sandbox-bwrap.js'
import type { Mount } from '../sandbox-mounts.js'
import { setAgentSlice } from '../scope-slices.js'
import { admitStart, clearStop, watchBudget } from './budget.js'
import { agentSliceUnit, endSliceUnit, startSliceUnit } from './cgroup.js'
import { engineHost, type EngineHost } from './prereqs.js'
import { descendantNamed, runsAs } from './procs.js'
import { BLOCKED_USERNS, mapRange, removeInRange, repairOwnership } from './range.js'
import {
  CGROUP_LAUNCHER,
  CGROUP_SLOT,
  ENGINE_NODE,
  ENGINE_PRIVATE,
  ENGINE_STAGE,
  ENGINE_TMP,
  engineDataDir,
  PULL_PORT,
  ROOT_STAGE,
} from './scripts.js'
import { claimSlice, heldSlice, releaseSlice, type SliceAgent } from './slices.js'

const READY_MS = 30_000
const POLL_MS = 100
const STOP_MS = 10_000
const KILL_MS = 5_000
const PROXY = `http://127.0.0.1:${String(PULL_PORT)}`

/** What an agent's engine starts from: its sandbox's folders, mounts and scope. */
export interface EngineSpec {
  task: SliceAgent
  /** The agent's sandbox state folder and the host folders behind its home and /tmp. */
  folders: EngineFolders
  /** The home path inside the sandbox. */
  home: string
  /** The agent's sandbox mounts, so the engine sees exactly what the agent sees. */
  mounts: readonly Mount[]
  /** The agent's folders, home access, ssh and hidden paths; a change restarts the engine. */
  access: string
  /** Whether this sandbox may restart an engine whose access changed, else it joins it. */
  restart: boolean
  /** The engine's own scope, delegated, held to the agent's caps. */
  scope: ScopePlan
}

interface Engine {
  child: ChildProcess
  /** A process in the engine's first user namespace, which the agent's sandboxes start from. */
  root: number
  dockerd: number
  /** The access it started with; the agent's session with another restarts it. */
  access: string
  stopWatch: () => void
}

/** Where an agent's sandbox joins its engine: the first user namespace and the engine's network. */
export interface EngineTarget {
  user: number
  net: number
}

const engines = new Map<string, Engine>()
const starting = new Map<string, Promise<EngineTarget>>()

/** The agent's sandbox state folder and the host folders behind its home and /tmp. */
export interface EngineFolders {
  state: string
  home: string
  tmp: string
}

/** The engine's folders on the host: its run state in the agent's /tmp and its storage. */
export const engineDirs = (folders: Pick<EngineFolders, 'home' | 'tmp'>) => ({
  tmp: path.join(folders.tmp, path.basename(ENGINE_TMP)),
  data: path.join(folders.home, engineDataDir('').replace(/^\//, '')),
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
    runc: findBinary('runc'),
    stat: findBinary('stat'),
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
    ...['--ro-bind', process.execPath, ENGINE_NODE],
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

async function start(spec: EngineSpec): Promise<EngineTarget> {
  const host = hostOrThrow()
  const dirs = engineDirs(spec.folders)
  const dir = spec.folders.state
  admitStart(dir)
  const slice = claimSlice(host, spec.task, writableOf(spec.mounts))
  await removeInRange({ host, slice }, fs.existsSync(dirs.tmp) ? [dirs.tmp] : [])
  fs.mkdirSync(dirs.tmp, { recursive: true, mode: 0o700 })
  const log = path.join(dirs.tmp, 'engine.log')
  const out = fs.openSync(log, 'a', 0o600)
  const env = { PATH: process.env.PATH ?? '', XDG_RUNTIME_DIR: spec.scope.host.runtimeDir }
  const args = ['-c', `unset XDG_RUNTIME_DIR\n${CGROUP_LAUNCHER}`, 'seti-engine', ...outerArgs(spec)]
  await startSliceUnit(spec.scope)
  setAgentSlice(spec.task.id, agentSliceUnit(spec.task.id))
  const child = launch({ ...spec.scope, extra: ['Delegate=yes'] }, '/bin/sh', args, (file, fileArgs) =>
    spawn(file, fileArgs, { env, stdio: ['ignore', out, out, 'pipe', 'pipe'] }),
  )
  fs.closeSync(out)
  child.once('exit', () => {
    if (engines.get(spec.task.id)?.child === child) {
      engines.get(spec.task.id)?.stopWatch()
      engines.delete(spec.task.id)
    }
  })
  try {
    await mapRange(child, host, slice)
    const ready = await waitReady(child, path.join(dirs.tmp, 'docker.sock'), log)
    const stopWatch = watchBudget({ dir, socket: path.join(dirs.tmp, 'docker.sock'), log }, (over) => {
      fs.appendFileSync(log, `Seti stopped the engine: ${over.why}. ${over.lever}.\n`)
      child.kill('SIGTERM')
    })
    engines.set(spec.task.id, { child, ...ready, access: spec.access, stopWatch })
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
  const exited = new Promise<boolean>((resolve) => {
    engine.child.once('exit', () => {
      resolve(true)
    })
  })
  const after = async (ms: number) =>
    new Promise<boolean>((resolve) => {
      setTimeout(() => {
        resolve(false)
      }, ms)
    })
  engine.child.kill('SIGTERM')
  if (await Promise.race([exited, after(STOP_MS)])) {
    return
  }
  engine.child.kill('SIGKILL')
  await Promise.race([exited, after(KILL_MS)])
}

/**
 * Starts the agent's engine, or joins the one that runs. The agent's own session, which starts
 * while it is idle, restarts one that runs with older access, such as before the user narrowed
 * it: the old one stops with its containers first, and storage stays. Other sandboxes join it.
 */
export async function ensureEngine(spec: EngineSpec): Promise<{ target: EngineTarget; restarted: boolean }> {
  const running = engineTarget(spec.task.id)
  const engine = engines.get(spec.task.id)
  if (running !== null && (engine?.access === spec.access || !spec.restart)) {
    return { target: running, restarted: false }
  }
  if (engine !== undefined) {
    engines.delete(spec.task.id)
    await stop(engine)
  }
  const pending = starting.get(spec.task.id) ?? start(spec)
  starting.set(spec.task.id, pending)
  try {
    return { target: await pending, restarted: running !== null }
  } finally {
    starting.delete(spec.task.id)
  }
}

/**
 * Stops the agent's engine and keeps its storage and id slice, so its next sandbox starts it
 * again as after a restart of Seti; a move of its folders stops an idle one this way.
 */
export async function stopEngine(taskId: string): Promise<void> {
  const engine = engines.get(taskId)
  engines.delete(taskId)
  if (engine !== undefined) {
    await stop(engine)
  }
}

/**
 * Stops the agent's engine, which takes its containers with it, gives the user back every entry
 * its containers handed to the agent's ids in the folders it could write, removes its storage and
 * frees its id slice, even when the clean-up fails. Resolves to why the clean-up failed, or null.
 */
export async function endEngine(taskId: string, folders: EngineFolders): Promise<string | null> {
  const engine = engines.get(taskId)
  engines.delete(taskId)
  if (engine !== undefined) {
    await stop(engine)
  }
  setAgentSlice(taskId, null)
  await endSliceUnit(taskId)
  clearStop(folders.state)
  const { host } = engineHost()
  const held = host === null ? null : heldSlice(host, taskId)
  if (host === null || held === null) {
    return null
  }
  const range = { host, slice: held.slice }
  try {
    await repairOwnership(range, held.writable)
    const { tmp, data } = engineDirs(folders)
    await removeInRange(
      range,
      [tmp, data].filter((each) => fs.existsSync(each)),
    )
    return null
  } catch (e) {
    return errorText(e)
  } finally {
    releaseSlice(host, taskId)
  }
}

/** Gives the user back what the agent's containers took in its folders, while Docker stays on. */
export async function repairAgentFolders(taskId: string): Promise<void> {
  const { host } = engineHost()
  const held = host === null ? null : heldSlice(host, taskId)
  if (host !== null && held !== null) {
    await repairOwnership({ host, slice: held.slice }, held.writable)
  }
}
