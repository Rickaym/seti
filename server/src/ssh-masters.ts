import type { ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import type net from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import { type NodeAnswer, type NodeAsk, LOGIN_REASONS, type LoginReason } from '@seti/shared'
import { onShutdown } from './background.js'
import { readMasterHosts, type MasterHost } from './sandbox-ssh-files.js'
import { loginLimits, nextLogin, noteHostLogin, recentLogins, withHostLock } from './ssh-master-budget.js'
import {
  afterLogin,
  inUse,
  noBackoff,
  noReservations,
  quiet,
  type Backoff,
  type Reservations,
} from './ssh-master-pace.js'
import type { Method } from './ssh-master-signals.js'
import type { MasterUsage } from './ssh-master-usage.js'
import { closeWake, GONE, listenWake, say, writeState } from './ssh-master-wake.js'
import { linesRead, masterSocket, startMaster, stopMaster, type MasterDirs } from './ssh-master.js'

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
  /** Uses told it is ready whose sessions have not shown yet. */
  reservations: Reservations
  loggedInAt: number
  /** Set once Seti stops it, so its exit is not the server's. */
  stopped: boolean
}

interface TaskMasters {
  dirs: MasterDirs
  calls: MasterCalls
  built: Map<string, MasterHost>
  masters: Map<string, Master>
  /** Launches in a row that ended without a socket, by alias. */
  misses: Map<string, number>
  /** Why Seti will not log in to a host for this task until its sandbox starts again. */
  blocked: Map<string, string>
  /** When each host's master logged in, for the login budget. */
  logins: Map<string, number[]>
  /** How many sessions each host takes on one connection, as this agent learned it. */
  budgets: Map<string, Budget>
  /** Each host's run of logins that ended at once without a session, and the wait it set. */
  backoffs: Map<string, Backoff>
  wakes: Map<string, net.Server>
}

/** Launches in a row without a socket after which a master waits for a new sandbox. */
const MAX_MISSES = 3
/**
 * How long a use waits for a running session when the connection has no room for another, and
 * how long a learned session budget lasts after it last decided a use.
 */
export const masterTiming = { sessionWaitMs: 60_000, budgetMs: 3_600_000 }
/** A host's sessions per connection as one agent learned it, for the chain it was learned on. */
interface Budget {
  sessions: number
  digest: string
  until: number
}

const tasks = new Map<string, TaskMasters>()
/** Each task's last piece of work, so they run one after another. */
const queues = new Map<TaskMasters, Promise<unknown>>()
/** The login method each host took last, by alias and chain digest, so a relaunch skips the probe. */
const methods = new Map<string, Method>()
let stopping = false

const stampOf = (digest: string, password: string) =>
  createHash('sha256').update(`${digest}\0${password}`).digest('hex')

const hostKey = (alias: string, digest: string) => `${alias}\0${digest}`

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
    await linesRead(master.child)
    learn(task, alias, master)
    fs.rmSync(masterSocket(task.dirs.mux, alias), { force: true })
  }
}

/** Keeps the session budget the master's server showed, for this agent and this host only. */
function learn(task: TaskMasters, alias: string, master: Master): void {
  if (master.usage.budget !== null) {
    task.budgets.set(alias, {
      sessions: master.usage.budget,
      digest: master.digest,
      until: Date.now() + masterTiming.budgetMs,
    })
  }
}

/** The host's session budget for this agent, while it lasts and the chain is the one it was for. */
function budgetOf(task: TaskMasters, alias: string, digest: string): Budget | null {
  const budget = task.budgets.get(alias)
  return budget?.digest === digest && budget.until > Date.now() ? budget : null
}

/** A master that ends by itself: gone until the agent's next use, which logs in again. */
function watch(taskId: string, task: TaskMasters, alias: string, master: Master): void {
  master.child.once('close', () => {
    if (master.stopped || task.masters.get(alias) !== master) {
      return
    }
    task.masters.delete(alias)
    const { usage } = master
    learn(task, alias, master)
    paced(task, alias, usage.served > 0, Date.now() - master.loggedInAt)
    const tail = usage.tail.length === 0 ? '' : ` Its last lines: ${usage.tail.join(' | ')}`
    process.stderr.write(
      `ssh: the master of ${alias} for agent ${taskId} ended; it logs in again on the next use.${tail}\n`,
    )
  })
}

/** Counts a login that ended, so a run of empty ones makes the next wait longer. */
function paced(task: TaskMasters, alias: string, served: boolean, livedMs: number): void {
  task.backoffs.set(alias, afterLogin(task.backoffs.get(alias) ?? noBackoff(), served, livedMs, Date.now()))
}

const CHECK_HOST = 'The user can save the password again or check the host in Settings, SSH.'

/** What ends a launch that got no socket: no more logins for a real refusal or a few misses. */
async function missed(task: TaskMasters, login: MasterLogin, failure: { reason: LoginReason | null; final: boolean }) {
  const { alias } = login
  const reason = failure.reason ?? LOGIN_REASONS.unreached
  const misses = (task.misses.get(alias) ?? 0) + 1
  task.misses.set(alias, misses)
  const machine = reason === LOGIN_REASONS.machine
  if (failure.final || misses >= MAX_MISSES) {
    task.blocked.set(alias, machine ? reason : `${reason} ${CHECK_HOST}`)
  }
  if (machine) {
    return reason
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
    const now = Date.now()
    task.logins.set(alias, [...recentLogins(task.logins.get(alias) ?? [], now), now])
    noteHostLogin(alias, now)
    const key = hostKey(alias, digest)
    const started = await startMaster(login, login.password, task.dirs, methods.get(key) ?? null)
    if (started.method === null) {
      methods.delete(key)
    } else {
      methods.set(key, started.method)
    }
    if (!started.result.ok || started.child === null) {
      if (started.result.loggedIn) {
        paced(task, alias, false, 0)
      }
      const reason = started.result.loggedIn ? LOGIN_REASONS.stopped : await missed(task, login, started.result)
      process.stderr.write(`ssh: the password login to ${alias} for agent ${taskId} failed: ${reason}\n`)
      return false
    }
    const master = {
      stamp: stampOf(digest, login.password),
      digest,
      child: started.child,
      usage: started.usage,
      reservations: noReservations(),
      loggedInAt: Date.now(),
      stopped: false,
    }
    task.masters.set(alias, master)
    task.misses.delete(alias)
    writeState(task.dirs.mux, alias, say.ready(alias))
    watch(taskId, task, alias, master)
    return live(taskId, task)
  })
}

/**
 * Whether a running master can serve one more use. Against the sessions a host takes on one
 * connection count the sessions served and the uses told it is ready; a master that used them up
 * is spent once no session runs and no use holds a place. Until then the use hears it is busy.
 */
async function usable(task: TaskMasters, alias: string): Promise<'ready' | 'busy' | 'spent' | 'none'> {
  const current = task.masters.get(alias)
  if (current?.child.exitCode !== null || current.child.signalCode !== null) {
    return 'none'
  }
  if (!fs.existsSync(masterSocket(task.dirs.mux, alias))) {
    await stop(task, alias)
    return 'none'
  }
  learn(task, alias, current)
  const budget = budgetOf(task, alias, current.digest)
  const limit = task.built.get(alias)?.fresh === true ? 1 : budget?.sessions
  if (limit === undefined || current.usage.served + inUse(current).held < limit) {
    return 'ready'
  }
  if (budget !== null) {
    budget.until = Date.now() + masterTiming.budgetMs
  }
  return (await quiet(current, masterTiming.sessionWaitMs)) ? 'spent' : 'busy'
}

// A fresh session may follow the previous batch immediately. Wait out only the short login gap.
async function pacedLogin(task: TaskMasters, alias: string, fresh: boolean) {
  const own = task.logins.get(alias) ?? []
  const next = nextLogin(own, alias)
  const wait = next.at - Date.now()
  if (fresh && wait > 0 && wait <= loginLimits.gapMs) {
    await delay(wait)
    return nextLogin(own, alias)
  }
  return next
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
  const state = await usable(task, alias)
  if (state === 'ready' || state === 'busy') {
    if (state === 'busy') {
      writeState(task.dirs.mux, alias, say.busy(alias))
    }
    return state === 'ready'
  }
  if (state === 'spent') {
    await stop(task, alias)
  }
  const blocked = task.blocked.get(alias)
  if (blocked !== undefined) {
    writeState(task.dirs.mux, alias, say.blocked(alias, blocked))
    return false
  }
  const backoff = task.backoffs.get(alias)?.until ?? 0
  if (backoff > Date.now()) {
    writeState(task.dirs.mux, alias, say.backoff(alias, backoff))
    return false
  }
  const next = await pacedLogin(task, alias, built.fresh)
  if (!live(taskId, task)) {
    return false
  }
  if (next.at > Date.now()) {
    writeState(task.dirs.mux, alias, next.host ? say.laterForAll(alias, next.at) : say.later(alias, next.at))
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
  return queued(task, async () => {
    const ready = await ensure(taskId, task, alias)
    const master = task.masters.get(alias)
    if (ready && master !== undefined) {
      master.reservations.times.push(Date.now())
    }
    return ready
  })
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
        const ok = await demandSshMaster(taskId, alias)
        return ok && task.built.get(alias)?.fresh === true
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
    budgets: new Map(),
    backoffs: new Map(),
    wakes: new Map(),
  }
  task.calls = calls
  task.built = readMasterHosts(dirs.master)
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
    for (const alias of task.built.keys()) {
      writeState(task.dirs.mux, alias, say.restarting(alias))
    }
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
