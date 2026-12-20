import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { onShutdown } from './background.js'
import { findBinary } from './binaries.js'
import { errorText } from './error-text.js'
import { addToAgent, clearAgent } from './ssh-keys.js'
import { finishSshRefresh } from './ssh-refresh.js'

export const SSH_AGENT_SOCKET = 'agent.sock'
/** The pid of the ssh-agent Seti started in a folder, so a later start can stop one left behind. */
const PID_FILE = 'agent.pid'

const START_TIMEOUT_MS = 5000
/** How long one left behind gets to exit after SIGTERM, and again after SIGKILL. */
const STOP_GRACE_MS = 2000
const POLL_MS = 20

/** The private keys an agent holds, read fresh on every load. */
export type KeyLoader = () => Promise<string[]>

interface RunningAgent {
  child: ChildProcess
  socket: string
  keys: KeyLoader
}

/** Each agent's last load, so loads run one after another. */
const loads = new WeakMap<RunningAgent, Promise<void>>()

/** One ssh-agent per sandboxed task, and short-lived ones for scans, each with only its own keys. */
const agents = new Map<string, Promise<RunningAgent>>()

/** Every ssh-agent this process started and that still runs. */
const spawned = new Set<ChildProcess>()

/** Set once the process stops its ssh-agents, after which none starts. */
let stopping = false

/** Stops every ssh-agent this process started, by its own pid, as the process ends. */
export function killSshAgents(): void {
  stopping = true
  agents.clear()
  for (const child of spawned) {
    child.kill('SIGTERM')
  }
}

process.on('exit', killSshAgents)
onShutdown(async () => {
  killSshAgents()
  return Promise.resolve()
})

/** Whether `done` holds within `ms`, checked every poll. */
async function within(ms: number, done: () => boolean | Promise<boolean>): Promise<boolean> {
  const started = Date.now()
  while (!(await done())) {
    if (Date.now() - started > ms) {
      return false
    }
    await sleep(POLL_MS)
  }
  return true
}

/** Whether something accepts connections on `socket`, which a file there alone does not prove. */
async function listens(socket: string): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = net.connect(socket)
    probe.once('connect', () => {
      probe.destroy()
      resolve(true)
    })
    probe.once('error', () => {
      resolve(false)
    })
  })
}

async function waitForListening(socket: string, child: ChildProcess): Promise<void> {
  const exited = () => child.exitCode !== null || child.signalCode !== null
  const ready = await within(START_TIMEOUT_MS, async () => exited() || listens(socket))
  if (exited()) {
    throw new Error(`ssh-agent did not start: it exited with ${String(child.exitCode ?? child.signalCode)}`)
  }
  if (!ready) {
    throw new Error(`ssh-agent did not start: nothing listened on its socket within ${String(START_TIMEOUT_MS)} ms`)
  }
}

async function load(agent: RunningAgent): Promise<void> {
  await clearAgent(agent.socket)
  for (const key of await agent.keys()) {
    await addToAgent(agent.socket, key).catch((e: unknown) => {
      process.stderr.write(`ssh-agent: a key could not be loaded: ${errorText(e)}\n`)
    })
  }
}

/** Whether `pid` is the ssh-agent serving `socket`, read from its command line, not its name. */
function servesSocket(pid: number, socket: string): boolean {
  let args: string[]
  try {
    args = fs.readFileSync(`/proc/${String(pid)}/cmdline`, 'utf8').split('\0')
  } catch {
    return false
  }
  return path.basename(args[0] ?? '') === 'ssh-agent' && args.slice(1, 4).join(' ') === `-D -a ${socket}`
}

function signal(pid: number, name: NodeJS.Signals): void {
  try {
    process.kill(pid, name)
  } catch {
    // It ended between the check and the signal.
  }
}

/**
 * Stops the ssh-agent an earlier server left on `socket`, by the exact pid it recorded, and waits
 * until it is gone: on exit it removes the socket path, which would take the new agent's socket.
 */
async function stopLeftBehind(dir: string, socket: string): Promise<void> {
  let pid: number
  try {
    pid = Number(fs.readFileSync(path.join(dir, PID_FILE), 'utf8').trim())
  } catch {
    return
  }
  if (!Number.isInteger(pid) || pid <= 0 || !servesSocket(pid, socket)) {
    return
  }
  const gone = () => !servesSocket(pid, socket)
  signal(pid, 'SIGTERM')
  if (await within(STOP_GRACE_MS, gone)) {
    return
  }
  signal(pid, 'SIGKILL')
  if (!(await within(STOP_GRACE_MS, gone))) {
    throw new Error(`ssh-agent did not start: the one left on its socket (pid ${String(pid)}) did not stop`)
  }
}

/**
 * Starts an ssh-agent in `dir` once any left there is gone. ssh-agent is set-group-id on most
 * systems, which clears setpriv's parent-death signal, so the server stops each one itself.
 */
async function launch(dir: string, keys: KeyLoader): Promise<RunningAgent> {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  fs.chmodSync(dir, 0o700)
  const socket = path.join(dir, SSH_AGENT_SOCKET)
  await stopLeftBehind(dir, socket)
  if (stopping) {
    throw new Error('Seti is stopping, so no ssh-agent starts')
  }
  fs.rmSync(socket, { force: true })
  const child = spawn(findBinary('setpriv'), ['--pdeathsig', 'TERM', findBinary('ssh-agent'), '-D', '-a', socket], {
    stdio: 'ignore',
  })
  fs.writeFileSync(path.join(dir, PID_FILE), String(child.pid ?? ''), { mode: 0o600 })
  spawned.add(child)
  child.on('exit', () => spawned.delete(child))
  try {
    await waitForListening(socket, child)
  } catch (e) {
    child.kill('SIGTERM')
    throw e
  }
  return { child, socket, keys }
}

/** Registers agent `id` at once, so a second caller waits for this start instead of its own. */
async function start(id: string, dir: string, keys: KeyLoader): Promise<RunningAgent> {
  if (stopping) {
    throw new Error('Seti is stopping, so no ssh-agent starts')
  }
  const ready = launch(dir, keys)
  agents.set(id, ready)
  const forget = () => {
    if (agents.get(id) === ready) {
      agents.delete(id)
    }
  }
  return ready.then(
    (agent) => {
      agent.child.once('exit', forget)
      return agent
    },
    (e: unknown) => {
      forget()
      throw e
    },
  )
}

async function reload(agent: RunningAgent): Promise<void> {
  const next = (loads.get(agent) ?? Promise.resolve()).catch(() => undefined).then(async () => load(agent))
  loads.set(agent, next)
  await next
}

/** The socket of agent `id` in `dir`, started on first use and loaded with exactly `keys` now. */
export async function sshAgentSocket(id: string, dir: string, keys: KeyLoader): Promise<string> {
  const existing = agents.get(id)
  const agent = await (existing ?? start(id, dir, keys))
  agent.keys = keys
  await reload(agent)
  return agent.socket
}

/** Loads every running agent's keys again, as after a key, login, host or access change. */
export async function reloadSshAgents(): Promise<void> {
  const running = await Promise.all([...agents.values()].map(async (agent) => agent.catch(() => null)))
  await finishSshRefresh(() => running.map(async (agent) => (agent === null ? undefined : reload(agent))))
}

export async function stopSshAgent(id: string): Promise<void> {
  const current = agents.get(id)
  agents.delete(id)
  const agent = await current?.catch(() => null)
  agent?.child.kill('SIGTERM')
}

export async function stopSshAgents(): Promise<void> {
  await Promise.all([...agents.keys()].map(stopSshAgent))
}
