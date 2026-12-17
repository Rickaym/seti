import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { onShutdown } from './background.js'
import { MASTER_CONFIG, MASTER_HOSTS, startMaster, type MasterDirs, type RunningMaster } from './ssh-master.js'

/** The passwords of the task's usable password hosts, asked fresh each time masters are checked. */
export type PasswordLoader = () => Promise<{ alias: string; password: string }[]>

interface Master {
  /** Changes when the host's config, pinned keys or password do, which restarts the master. */
  stamp: string
  running: RunningMaster
  /** Set once it needs no retry: Seti stopped it, or ssh refused a login no retry fixes. */
  stopped: boolean
}

interface TaskMasters {
  dirs: MasterDirs
  load: PasswordLoader
  masters: Map<string, Master>
  retries: Map<string, { timer: NodeJS.Timeout | null; delay: number }>
}

/** A master to start: its host, password and stamp. */
interface Login {
  alias: string
  password: string
  stamp: string
}

const FIRST_RETRY_MS = 5000
const LAST_RETRY_MS = 300_000
/** ssh's words for a login no retry fixes: a wrong password or a host key that is not pinned. */
const FINAL = /Permission denied|Host key verification failed|REMOTE HOST IDENTIFICATION HAS CHANGED/

const tasks = new Map<string, TaskMasters>()
/** Each task's last check, so checks run one after another. */
const queues = new Map<TaskMasters, Promise<void>>()
let stopping = false

const stampOf = (config: string, alias: string, password: string) =>
  createHash('sha256').update(`${config}\0${alias}\0${password}`).digest('hex')

function read(file: string): string {
  try {
    return fs.readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}

function stop(task: TaskMasters, alias: string): void {
  const master = task.masters.get(alias)
  task.masters.delete(alias)
  const timer = task.retries.get(alias)?.timer
  if (timer !== undefined && timer !== null) {
    clearTimeout(timer)
  }
  task.retries.delete(alias)
  if (master !== undefined) {
    master.stopped = true
    master.running.child.kill('SIGTERM')
  }
}

function check(taskId: string, task: TaskMasters): void {
  const last = queues.get(task) ?? Promise.resolve()
  queues.set(
    task,
    last.then(async () => reconcile(taskId, task)).catch(() => undefined),
  )
}

function retryLater(taskId: string, task: TaskMasters, alias: string): void {
  if (stopping || tasks.get(taskId) !== task) {
    return
  }
  const delay = Math.min((task.retries.get(alias)?.delay ?? FIRST_RETRY_MS / 2) * 2, LAST_RETRY_MS)
  const timer = setTimeout(() => {
    task.retries.set(alias, { timer: null, delay })
    check(taskId, task)
  }, delay)
  timer.unref()
  task.retries.set(alias, { timer, delay })
}

/** Starts one master and waits until it serves its socket or stops; a stop retries unless final. */
async function launch(taskId: string, task: TaskMasters, { alias, password, stamp }: Login): Promise<void> {
  const running = startMaster(alias, password, task.dirs)
  const master: Master = { stamp, running, stopped: false }
  task.masters.set(alias, master)
  running.child.once('exit', () => {
    if (master.stopped || task.masters.get(alias) !== master) {
      return
    }
    const failure = running.failure()
    process.stderr.write(`ssh: the password login to ${alias} for agent ${taskId} stopped: ${failure}\n`)
    if (FINAL.test(failure)) {
      master.stopped = true
      return
    }
    task.masters.delete(alias)
    retryLater(taskId, task, alias)
  })
  if ((await running.ready) === null) {
    task.retries.delete(alias)
  }
}

/** Runs a master for each password host the task's sandbox lists and the agent still reaches. */
async function reconcile(taskId: string, task: TaskMasters): Promise<void> {
  const aliases = read(path.join(task.dirs.master, MASTER_HOSTS)).split('\n').filter(Boolean)
  const config = read(path.join(task.dirs.master, MASTER_CONFIG)) + read(path.join(task.dirs.files, 'known_hosts'))
  const passwords = new Map((await task.load().catch(() => [])).map((entry) => [entry.alias, entry.password]))
  for (const alias of new Set([...task.masters.keys(), ...task.retries.keys()])) {
    if (!aliases.includes(alias) || !passwords.has(alias)) {
      stop(task, alias)
    }
  }
  for (const alias of aliases) {
    const password = passwords.get(alias)
    if (password === undefined || stopping || tasks.get(taskId) !== task || task.retries.get(alias)?.timer) {
      continue
    }
    const stamp = stampOf(config, alias, password)
    const current = task.masters.get(alias)
    if (current?.stamp === stamp && (current.running.child.exitCode === null || current.stopped)) {
      continue
    }
    stop(task, alias)
    await launch(taskId, task, { alias, password, stamp })
  }
}

/** Starts or updates the masters of a task's password hosts; they log in in the background. */
export function openSshMasters(taskId: string, dirs: MasterDirs, load: PasswordLoader): void {
  if (stopping) {
    return
  }
  const task = tasks.get(taskId) ?? { dirs, load, masters: new Map(), retries: new Map() }
  task.load = load
  tasks.set(taskId, task)
  check(taskId, task)
}

/** Checks every task's masters again, as after a password, host or access change. */
export function reloadSshMasters(): void {
  for (const [taskId, task] of tasks) {
    check(taskId, task)
  }
}

export function stopSshMasters(taskId: string): void {
  const task = tasks.get(taskId)
  tasks.delete(taskId)
  if (task !== undefined) {
    queues.delete(task)
    for (const alias of new Set([...task.masters.keys(), ...task.retries.keys()])) {
      stop(task, alias)
    }
  }
}

/** Stops every master this process started, by its own pid, as the process ends. */
export function killSshMasters(): void {
  stopping = true
  for (const taskId of [...tasks.keys()]) {
    stopSshMasters(taskId)
  }
}

process.on('exit', killSshMasters)
onShutdown(async () => {
  killSshMasters()
  return Promise.resolve()
})
