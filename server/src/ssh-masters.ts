import type { ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { type NodeAnswer, type NodeAsk, LOGIN_REASONS, type LoginReason } from '@seti/shared'
import { onShutdown } from './background.js'
import type { Method } from './ssh-master-signals.js'
import { MASTER_HOSTS, masterSocket, startMaster, stopMaster, type MasterDirs } from './ssh-master.js'

type MasterLogin = NodeAnswer<'ssh.passwords'>['passwords'][number]

/** How a task's masters reach the control plane: for passwords, and to report a final refusal. */
export interface MasterCalls {
  load: () => Promise<MasterLogin[]>
  refused: (refusal: NodeAsk<'ssh.refused'>) => Promise<void>
}

interface Master {
  /** The chain digest and password it logged in with; a change stops it. */
  stamp: string
  child: ChildProcess | null
  /** Set once it needs no retry: Seti stopped it, or a login failed in a way no retry fixes. */
  stopped: boolean
  loggedInAt: number
}

interface Retry {
  timer: NodeJS.Timeout | null
  delay: number
}

interface TaskMasters {
  dirs: MasterDirs
  calls: MasterCalls
  masters: Map<string, Master>
  retries: Map<string, Retry>
  /** Launches in a row that ended without a socket, by alias. */
  misses: Map<string, number>
}

/** Timing a test may shorten; nothing else changes it. */
const timing = { firstRetryMs: 5000, lastRetryMs: 300_000, reloginFloorMs: 180_000 }
/** Launches in a row without a socket after which a master waits for a change, whatever failed. */
const MAX_MISSES = 3

const tasks = new Map<string, TaskMasters>()
/** Each task's last check, so checks run one after another. */
const queues = new Map<TaskMasters, Promise<void>>()
/** Each task's later check after the control plane did not answer. */
const rechecks = new Map<TaskMasters, Retry>()
/** The login method each host took last, by alias and chain digest, so a relaunch skips the probe. */
const methods = new Map<string, Method>()
/** One login per host at a time on this node, across every task, so a refusal stops the rest. */
const hostLocks = new Map<string, Promise<void>>()
let stopping = false

/** For tests only: shorter retry delays and re-login floor. */
export function sshMasterTimingForTests(next: Partial<typeof timing>): void {
  Object.assign(timing, next)
}

const stampOf = (digest: string, password: string) =>
  createHash('sha256').update(`${digest}\0${password}`).digest('hex')

/** The task's password hosts as its sandbox was built, by alias, with their chain digests. */
function builtFor(dirs: MasterDirs): Map<string, string> {
  let text = ''
  try {
    text = fs.readFileSync(path.join(dirs.master, MASTER_HOSTS), 'utf8')
  } catch {
    return new Map()
  }
  return new Map(
    text.split('\n').flatMap((line) => (line.includes(' ') ? [line.split(' ', 2) as [string, string]] : [])),
  )
}

const later = (retry: Retry | null | undefined) =>
  Math.min((retry?.delay ?? timing.firstRetryMs / 2) * 2, timing.lastRetryMs)

async function stop(task: TaskMasters, alias: string): Promise<void> {
  const master = task.masters.get(alias)
  task.masters.delete(alias)
  const timer = task.retries.get(alias)?.timer
  if (timer !== undefined && timer !== null) {
    clearTimeout(timer)
  }
  task.retries.delete(alias)
  if (master !== undefined) {
    master.stopped = true
    if (master.child !== null) {
      await stopMaster(master.child)
    }
    fs.rmSync(masterSocket(task.dirs.mux, alias), { force: true })
  }
}

function check(taskId: string, task: TaskMasters): void {
  const last = queues.get(task) ?? Promise.resolve()
  queues.set(
    task,
    last.then(async () => reconcile(taskId, task)).catch(() => undefined),
  )
}

const live = (taskId: string, task: TaskMasters) => !stopping && tasks.get(taskId) === task

function retryLater(taskId: string, task: TaskMasters, alias: string, floor = 0): void {
  if (!live(taskId, task)) {
    return
  }
  const delay = Math.max(later(task.retries.get(alias)), floor)
  const timer = setTimeout(() => {
    task.retries.set(alias, { timer: null, delay })
    check(taskId, task)
  }, delay)
  timer.unref()
  task.retries.set(alias, { timer, delay })
}

/** Checks again later when the control plane could not answer, without logging in meanwhile. */
function recheckLater(taskId: string, task: TaskMasters): void {
  const last = rechecks.get(task)
  if (!live(taskId, task) || last?.timer) {
    return
  }
  const delay = later(last)
  const timer = setTimeout(() => {
    rechecks.set(task, { timer: null, delay })
    check(taskId, task)
  }, delay)
  timer.unref()
  rechecks.set(task, { timer, delay })
}

async function withHostLock(alias: string, run: () => Promise<void>): Promise<void> {
  const last = hostLocks.get(alias) ?? Promise.resolve()
  const next = last.then(run, run)
  hostLocks.set(alias, next)
  await next
}

/** A master that served its socket and then stopped: logs in again no sooner than the floor. */
function watch(taskId: string, task: TaskMasters, alias: string, master: Master): void {
  master.child?.once('exit', () => {
    if (master.stopped || task.masters.get(alias) !== master) {
      return
    }
    task.masters.delete(alias)
    process.stderr.write(`ssh: the master of ${alias} for agent ${taskId} stopped; it logs in again later\n`)
    retryLater(taskId, task, alias, master.loggedInAt + timing.reloginFloorMs - Date.now())
  })
}

/** What ends a launch that got no socket: wait for a change, or try again a few times. */
async function missed(
  taskId: string,
  task: TaskMasters,
  login: MasterLogin,
  failure: { reason: LoginReason | null; final: boolean },
) {
  const { alias } = login
  const reason = failure.reason ?? LOGIN_REASONS.unreached
  process.stderr.write(`ssh: the password login to ${alias} for agent ${taskId} failed: ${reason}\n`)
  const misses = (task.misses.get(alias) ?? 0) + 1
  task.misses.set(alias, misses)
  if (failure.final || misses >= MAX_MISSES) {
    task.masters.set(alias, { stamp: stampOf(login.digest, login.password), child: null, stopped: true, loggedInAt: 0 })
  }
  if (failure.final && reason !== LOGIN_REASONS.unreached && reason !== LOGIN_REASONS.stopped) {
    await task.calls.refused({ alias, digest: login.digest, reason }).catch(() => undefined)
  } else if (misses < MAX_MISSES) {
    retryLater(taskId, task, alias)
  }
}

/**
 * One launch of a host's master, under the host's lock: it asks for the password again, so a
 * refusal another task just reported stops it before it sends anything.
 */
async function launch(taskId: string, task: TaskMasters, alias: string, digest: string): Promise<void> {
  await withHostLock(alias, async () => {
    const login = await task.calls.load().then(
      (logins) => logins.find((entry) => entry.alias === alias) ?? null,
      () => undefined,
    )
    if (login === undefined) {
      recheckLater(taskId, task)
      return
    }
    if (login?.digest !== digest || !live(taskId, task)) {
      return
    }
    const methodKey = `${alias}\0${digest}`
    const started = await startMaster(login, login.password, task.dirs, methods.get(methodKey) ?? null)
    if (started.method === null) {
      methods.delete(methodKey)
    } else {
      methods.set(methodKey, started.method)
    }
    if (started.result.loggedIn && started.child === null) {
      retryLater(taskId, task, alias, timing.reloginFloorMs)
      return
    }
    if (!started.result.ok || started.child === null) {
      await missed(taskId, task, login, started.result)
      return
    }
    const master = {
      stamp: stampOf(digest, login.password),
      child: started.child,
      stopped: false,
      loggedInAt: Date.now(),
    }
    task.masters.set(alias, master)
    task.misses.delete(alias)
    task.retries.delete(alias)
    watch(taskId, task, alias, master)
    if (!live(taskId, task)) {
      await stop(task, alias)
    }
  })
}

/** Whether a host needs a launch now: it matches, has no retry pending and no master for it. */
function wanted(taskId: string, task: TaskMasters, login: MasterLogin | undefined, digest: string): boolean {
  if (login?.digest !== digest || !live(taskId, task) || task.retries.get(login.alias)?.timer) {
    return false
  }
  const current = task.masters.get(login.alias)
  const kept = current?.child?.exitCode === null || current?.stopped === true
  return !(current?.stamp === stampOf(digest, login.password) && kept)
}

/** Runs a master for each password host the sandbox was built with, while the host still matches. */
async function reconcile(taskId: string, task: TaskMasters): Promise<void> {
  const built = builtFor(task.dirs)
  const logins = await task.calls.load().catch(() => null)
  if (logins === null) {
    recheckLater(taskId, task)
    return
  }
  rechecks.delete(task)
  const now = new Map(logins.map((login) => [login.alias, login]))
  for (const alias of new Set([...task.masters.keys(), ...task.retries.keys()])) {
    if (now.get(alias)?.digest !== built.get(alias)) {
      await stop(task, alias)
    }
  }
  for (const [alias, digest] of built) {
    if (wanted(taskId, task, now.get(alias), digest)) {
      await stop(task, alias)
      await launch(taskId, task, alias, digest)
    }
  }
}

/** Starts or updates the masters of a task's password hosts, as its sandbox starts. */
export function openSshMasters(taskId: string, dirs: MasterDirs, calls: MasterCalls): void {
  if (stopping) {
    return
  }
  const task = tasks.get(taskId) ?? {
    dirs,
    calls,
    masters: new Map(),
    retries: new Map(),
    misses: new Map(),
  }
  task.calls = calls
  task.misses.clear()
  tasks.set(taskId, task)
  check(taskId, task)
}

/** Checks every task's masters again, as after a password, host, key or access change. */
export function reloadSshMasters(): void {
  for (const [taskId, task] of tasks) {
    check(taskId, task)
  }
}

/** Stops a task's masters and waits until they are gone. */
export async function stopSshMasters(taskId: string): Promise<void> {
  const task = tasks.get(taskId)
  tasks.delete(taskId)
  if (task === undefined) {
    return
  }
  queues.delete(task)
  const recheck = rechecks.get(task)?.timer
  if (recheck !== undefined && recheck !== null) {
    clearTimeout(recheck)
  }
  rechecks.delete(task)
  await Promise.all(
    [...new Set([...task.masters.keys(), ...task.retries.keys()])].map(async (alias) => stop(task, alias)),
  )
}

/** Stops every master this process started, by its own pid, as the process ends. */
export function killSshMasters(): void {
  stopping = true
  for (const task of tasks.values()) {
    for (const master of task.masters.values()) {
      master.stopped = true
      master.child?.kill('SIGTERM')
    }
  }
  tasks.clear()
}

process.on('exit', killSshMasters)
onShutdown(async () => {
  killSshMasters()
  return Promise.resolve()
})
