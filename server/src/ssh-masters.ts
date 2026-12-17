import type { ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import type net from 'node:net'
import path from 'node:path'
import { type NodeAnswer, type NodeAsk, LOGIN_REASONS, type LoginReason } from '@seti/shared'
import { onShutdown } from './background.js'
import { nextLoginAt, recentLogins } from './ssh-master-budget.js'
import type { Method } from './ssh-master-signals.js'
import { closeWake, GONE, listenWake, say, writeState } from './ssh-master-wake.js'
import { MASTER_HOSTS, masterSocket, startMaster, stopMaster, type MasterDirs, type MasterUsage } from './ssh-master.js'

type MasterLogin = NodeAnswer<'ssh.passwords'>['passwords'][number]

/** How a task's masters reach the control plane: for passwords, and to report a final refusal. */
export interface MasterCalls {
  load: () => Promise<MasterLogin[]>
  refused: (refusal: NodeAsk<'ssh.refused'>) => Promise<void>
}

interface Master {
  /** The chain digest and password it logged in with; a change stops it. */
  stamp: string
  digest: string
  child: ChildProcess
  usage: MasterUsage
  /** Set once Seti stops it, so its exit is not the server's. */
  stopped: boolean
}

/** A password host as the task's sandbox was built: its chain digest, and its password jump hosts. */
interface Built {
  digest: string
  needs: string[]
}

interface TaskMasters {
  dirs: MasterDirs
  calls: MasterCalls
  built: Map<string, Built>
  masters: Map<string, Master>
  /** Launches in a row that ended without a socket, by alias. */
  misses: Map<string, number>
  /** Why Seti will not log in to a host for this task until its sandbox starts again. */
  blocked: Map<string, string>
  /** When each host's master logged in, for the login budget. */
  logins: Map<string, number[]>
  wakes: Map<string, net.Server>
}

/** Launches in a row without a socket after which a master waits for a new sandbox. */
const MAX_MISSES = 3
/** How long a use of a host that takes one session per connection waits for the one before it. */
const SESSION_WAIT_MS = 60_000
/** A server that ends the connection this soon after a session ended takes one per connection. */
const ENDED_WITH_SESSION_MS = 5000

const tasks = new Map<string, TaskMasters>()
/** Each task's last piece of work, so they run one after another. */
const queues = new Map<TaskMasters, Promise<unknown>>()
/** The login method each host took last, by alias and chain digest, so a relaunch skips the probe. */
const methods = new Map<string, Method>()
/** Hosts seen to take one session per connection, by alias and chain digest. */
const singleSession = new Set<string>()
/** Uses that wait for their turn, by task and alias, so many at once share one. */
const pending = new Map<string, Promise<boolean>>()
/** One login per host at a time on this node, across every task, so a refusal stops the rest. */
const hostLocks = new Map<string, Promise<void>>()
let stopping = false

const stampOf = (digest: string, password: string) =>
  createHash('sha256').update(`${digest}\0${password}`).digest('hex')

const hostKey = (alias: string, digest: string) => `${alias}\0${digest}`

/** The task's password hosts as its sandbox was built: a line each, alias, digest, jump hosts. */
function builtFor(dirs: MasterDirs): Map<string, Built> {
  let text = ''
  try {
    text = fs.readFileSync(path.join(dirs.master, MASTER_HOSTS), 'utf8')
  } catch {
    return new Map()
  }
  return new Map(
    text.split('\n').flatMap((line) => {
      const [alias, digest, needs = ''] = line.split(' ')
      return alias === undefined || digest === undefined
        ? []
        : [[alias, { digest, needs: needs.split(',').filter(Boolean) }]]
    }),
  )
}

const live = (taskId: string, task: TaskMasters) => !stopping && tasks.get(taskId) === task

/** Runs `work` after the task's earlier work, so wakes and checks never overlap. */
async function queued<T>(task: TaskMasters, work: () => Promise<T>): Promise<T> {
  const last = queues.get(task) ?? Promise.resolve()
  const next = last.catch(() => undefined).then(work)
  queues.set(
    task,
    next.catch(() => undefined),
  )
  return next
}

async function stop(task: TaskMasters, alias: string): Promise<void> {
  const master = task.masters.get(alias)
  task.masters.delete(alias)
  if (master !== undefined) {
    master.stopped = true
    await stopMaster(master.child)
    fs.rmSync(masterSocket(task.dirs.mux, alias), { force: true })
  }
}

async function withHostLock<T>(alias: string, run: () => Promise<T>): Promise<T> {
  const last = hostLocks.get(alias) ?? Promise.resolve()
  const next = last.then(run, run)
  hostLocks.set(
    alias,
    next.then(
      () => undefined,
      () => undefined,
    ),
  )
  return next
}

/** A master that ends by itself: gone until the agent's next use, which logs in again. */
function watch(taskId: string, task: TaskMasters, alias: string, master: Master): void {
  master.child.once('exit', () => {
    if (master.stopped || task.masters.get(alias) !== master) {
      return
    }
    task.masters.delete(alias)
    const { usage } = master
    if (usage.channelRefused || (usage.served > 0 && Date.now() - usage.lastSessionEnd < ENDED_WITH_SESSION_MS)) {
      singleSession.add(hostKey(alias, master.digest))
    }
    process.stderr.write(`ssh: the master of ${alias} for agent ${taskId} ended; it logs in again on the next use\n`)
  })
}

/** What ends a launch that got no socket: no more logins for a real refusal or a few misses. */
async function missed(task: TaskMasters, login: MasterLogin, failure: { reason: LoginReason | null; final: boolean }) {
  const { alias } = login
  const reason = failure.reason ?? LOGIN_REASONS.unreached
  const misses = (task.misses.get(alias) ?? 0) + 1
  task.misses.set(alias, misses)
  if (failure.final || misses >= MAX_MISSES) {
    task.blocked.set(alias, `${reason} The user can save the password again or check the host in Settings, SSH.`)
  }
  if (failure.final && reason !== LOGIN_REASONS.unreached && reason !== LOGIN_REASONS.stopped) {
    await task.calls.refused({ alias, digest: login.digest, reason }).catch(() => undefined)
  }
  return reason
}

/**
 * One login under the host's lock: it asks for the password again first, so a refusal another
 * task just reported stops it before it sends anything. True once a master serves the host.
 */
async function launch(taskId: string, task: TaskMasters, alias: string, digest: string): Promise<boolean> {
  return withHostLock(alias, async () => {
    const login = await task.calls.load().then(
      (logins) => logins.find((entry) => entry.alias === alias) ?? null,
      () => null,
    )
    if (login === null) {
      writeState(task.dirs.mux, alias, say.blocked(alias, GONE))
    }
    if (login?.digest !== digest || !live(taskId, task)) {
      return false
    }
    task.logins.set(alias, [...recentLogins(task.logins.get(alias) ?? [], Date.now()), Date.now()])
    const key = hostKey(alias, digest)
    const started = await startMaster(login, login.password, task.dirs, methods.get(key) ?? null)
    if (started.method === null) {
      methods.delete(key)
    } else {
      methods.set(key, started.method)
    }
    if (!started.result.ok || started.child === null) {
      const reason = started.result.loggedIn ? LOGIN_REASONS.stopped : await missed(task, login, started.result)
      process.stderr.write(`ssh: the password login to ${alias} for agent ${taskId} failed: ${reason}\n`)
      return false
    }
    const master = {
      stamp: stampOf(digest, login.password),
      digest,
      child: started.child,
      usage: started.usage,
      stopped: false,
    }
    task.masters.set(alias, master)
    task.misses.delete(alias)
    writeState(task.dirs.mux, alias, say.ready(alias))
    watch(taskId, task, alias, master)
    return live(taskId, task)
  })
}

const sessionsEnded = async (usage: MasterUsage) => {
  const started = Date.now()
  while (usage.active > 0 && Date.now() - started < SESSION_WAIT_MS) {
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
}

/** Whether a running master can serve one more use; one that served its one session is retired. */
async function usable(task: TaskMasters, alias: string, digest: string): Promise<boolean> {
  const current = task.masters.get(alias)
  if (current?.child.exitCode !== null || current.child.signalCode !== null) {
    return false
  }
  if (current.usage.channelRefused) {
    singleSession.add(hostKey(alias, digest))
  }
  if (!singleSession.has(hostKey(alias, digest))) {
    return true
  }
  await sessionsEnded(current.usage)
  if (current.usage.served === 0) {
    return true
  }
  await stop(task, alias)
  return false
}

/** Brings up the master of `alias`, its password jump hosts first, if the budget allows a login. */
async function ensure(taskId: string, task: TaskMasters, alias: string): Promise<boolean> {
  const built = task.built.get(alias)
  if (built === undefined) {
    return false
  }
  for (const need of built.needs) {
    if (!(await ensure(taskId, task, need))) {
      writeState(task.dirs.mux, alias, say.through(alias, need))
      return false
    }
  }
  if (await usable(task, alias, built.digest)) {
    return true
  }
  const blocked = task.blocked.get(alias)
  if (blocked !== undefined) {
    writeState(task.dirs.mux, alias, say.blocked(alias, blocked))
    return false
  }
  const at = nextLoginAt(task.logins.get(alias) ?? [], Date.now())
  if (at > Date.now()) {
    writeState(task.dirs.mux, alias, say.later(alias, at))
    return false
  }
  writeState(task.dirs.mux, alias, say.loggingIn(alias))
  return launch(taskId, task, alias, built.digest)
}

/**
 * What a use of `alias` asks for, as ssh in the agent's sandbox does before it looks for the
 * master's socket: the master, logged in now if none serves the host. True once one does.
 */
export async function demandSshMaster(taskId: string, alias: string): Promise<boolean> {
  const task = tasks.get(taskId)
  if (task === undefined) {
    return false
  }
  const key = `${taskId}\0${alias}`
  const waiting = pending.get(key)
  if (waiting !== undefined) {
    return waiting
  }
  const next = queued(task, async () => {
    pending.delete(key)
    return ensure(taskId, task, alias)
  })
  pending.set(key, next)
  return next
}

/** Stops masters whose host the control plane no longer gives the task as its sandbox was built. */
async function reconcile(task: TaskMasters): Promise<void> {
  const logins = await task.calls.load().catch(() => null)
  if (logins === null) {
    return
  }
  const now = new Map(logins.map((login) => [login.alias, login]))
  for (const alias of [...task.masters.keys()]) {
    const login = now.get(alias)
    const master = task.masters.get(alias)
    const built = task.built.get(alias)
    if (login?.digest !== built?.digest || master?.stamp !== stampOf(login?.digest ?? '', login?.password ?? '')) {
      await stop(task, alias)
    }
  }
}

function listen(taskId: string, task: TaskMasters): void {
  for (const [alias, server] of task.wakes) {
    if (!task.built.has(alias)) {
      closeWake(server, task.dirs.mux, alias)
      task.wakes.delete(alias)
    }
  }
  for (const alias of task.built.keys()) {
    writeState(task.dirs.mux, alias, say.loggingIn(alias))
    if (!task.wakes.has(alias)) {
      const server = listenWake(task.dirs.mux, alias, async () => {
        await demandSshMaster(taskId, alias)
      })
      if (server !== null) {
        task.wakes.set(alias, server)
      }
    }
  }
}

/**
 * Readies a task's password hosts as its sandbox starts: no login yet, only the socket where the
 * agent's ssh asks for a master, so a host is logged in to when the agent uses it.
 */
export function openSshMasters(taskId: string, dirs: MasterDirs, calls: MasterCalls): void {
  if (stopping) {
    return
  }
  const known = tasks.get(taskId)
  const task: TaskMasters = known ?? {
    dirs,
    calls,
    built: new Map(),
    masters: new Map(),
    misses: new Map(),
    blocked: new Map(),
    logins: new Map(),
    wakes: new Map(),
  }
  task.calls = calls
  task.built = builtFor(dirs)
  task.misses.clear()
  task.blocked.clear()
  tasks.set(taskId, task)
  listen(taskId, task)
  void queued(task, async () => reconcile(task))
}

/** Checks every task's masters again, as after a password, host, key or access change. */
export function reloadSshMasters(): void {
  for (const task of tasks.values()) {
    void queued(task, async () => reconcile(task))
  }
}

/** Stops a task's masters and its wake sockets, and waits until the masters are gone. */
export async function stopSshMasters(taskId: string): Promise<void> {
  const task = tasks.get(taskId)
  tasks.delete(taskId)
  if (task === undefined) {
    return
  }
  queues.delete(task)
  for (const [alias, server] of task.wakes) {
    closeWake(server, task.dirs.mux, alias)
  }
  await Promise.all([...task.masters.keys()].map(async (alias) => stop(task, alias)))
}

/** Stops every master this process started, by its own pid, as the process ends. */
export function killSshMasters(): void {
  stopping = true
  for (const task of tasks.values()) {
    for (const [alias, server] of task.wakes) {
      closeWake(server, task.dirs.mux, alias)
    }
    for (const master of task.masters.values()) {
      master.stopped = true
      master.child.kill('SIGTERM')
    }
  }
  tasks.clear()
}

process.on('exit', killSshMasters)
onShutdown(async () => {
  killSshMasters()
  return Promise.resolve()
})
