import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { DOCKER_UNAVAILABLE } from '@seti/shared'
import { findBinary } from '../binaries.js'
import { errorText } from '../error-text.js'
import { launch, type ScopePlan } from '../memory-scope.js'
import { mountArgs } from '../sandbox-bwrap.js'
import type { Mount } from '../sandbox-mounts.js'
import { engineHost, type EngineHost } from './prereqs.js'
import { descendantNamed, runsAs } from './procs.js'
import { BLOCKED_USERNS, mapRange, removeInRange } from './range.js'
import {
  CGROUP_LAUNCHER,
  CGROUP_SLOT,
  ENGINE_PRIVATE,
  ENGINE_STAGE,
  ENGINE_TMP,
  engineDataDir,
  ROOT_STAGE,
} from './scripts.js'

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
  dockerd: number
}

const engines = new Map<string, Engine>()
const starting = new Map<string, Promise<number>>()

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

async function waitReady(child: ChildProcess, socket: string, log: string): Promise<number> {
  const deadline = Date.now() + READY_MS
  while (Date.now() < deadline && child.exitCode === null) {
    const dockerd = child.pid === undefined ? null : await descendantNamed(child.pid, 'dockerd')
    if (dockerd !== null && fs.existsSync(socket)) {
      return dockerd
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS))
  }
  throw new Error(`The agent's container engine did not start: ${logTail(log)}`)
}

async function start(spec: EngineSpec): Promise<number> {
  const host = hostOrThrow()
  const dirs = engineDirs(spec.dir)
  await removeInRange(host, fs.existsSync(dirs.tmp) ? [dirs.tmp] : [])
  fs.mkdirSync(dirs.tmp, { recursive: true, mode: 0o700 })
  const log = path.join(dirs.tmp, 'engine.log')
  const out = fs.openSync(log, 'a', 0o600)
  const env = { PATH: process.env.PATH ?? '', XDG_RUNTIME_DIR: spec.scope.host.runtimeDir }
  const args = ['-c', `unset XDG_RUNTIME_DIR\n${CGROUP_LAUNCHER}`, 'seti-engine', ...outerArgs(spec)]
  const child = launch({ ...spec.scope, extra: ['Delegate=yes'] }, '/bin/sh', args, (file, fileArgs) =>
    spawn(file, fileArgs, { env, stdio: ['ignore', out, out, 'pipe', 'pipe'] }),
  )
  fs.closeSync(out)
  child.once('exit', () => {
    if (engines.get(spec.taskId)?.child === child) {
      engines.delete(spec.taskId)
    }
  })
  try {
    await mapRange(child, host)
    const dockerd = await waitReady(child, path.join(dirs.tmp, 'docker.sock'), log)
    engines.set(spec.taskId, { child, dockerd })
    return dockerd
  } catch (e) {
    child.kill('SIGTERM')
    throw new Error(`${errorText(e)} ${logTail(log)}`.trim(), { cause: e })
  }
}

/** The pid of the agent's running dockerd, whose namespaces its sandboxes join, or null. */
export function engineTarget(taskId: string): number | null {
  const engine = engines.get(taskId)
  return engine !== undefined && runsAs(engine.dockerd, 'dockerd') ? engine.dockerd : null
}

/** Starts the agent's engine unless it runs; resolves to the pid its sandboxes join. */
export async function ensureEngine(spec: EngineSpec): Promise<number> {
  const running = engineTarget(spec.taskId)
  if (running !== null) {
    return running
  }
  const pending = starting.get(spec.taskId) ?? start(spec)
  starting.set(spec.taskId, pending)
  try {
    return await pending
  } finally {
    starting.delete(spec.taskId)
  }
}

async function stop(engine: Engine): Promise<void> {
  if (engine.child.exitCode !== null || engine.child.signalCode !== null) {
    return
  }
  const exited = new Promise((resolve) => engine.child.once('exit', resolve))
  engine.child.kill('SIGTERM')
  await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, STOP_MS))])
}

/** Stops the agent's engine, which takes its containers with it, and removes its storage. */
export async function endEngine(taskId: string, dir: string): Promise<void> {
  const engine = engines.get(taskId)
  engines.delete(taskId)
  if (engine !== undefined) {
    await stop(engine)
  }
  const { tmp, data } = engineDirs(dir)
  const left = [tmp, data].filter((each) => fs.existsSync(each))
  if (left.length > 0) {
    await removeInRange(hostOrThrow(), left)
  }
}
