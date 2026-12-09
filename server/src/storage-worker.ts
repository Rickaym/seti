import { fork, type ChildProcess } from 'node:child_process'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
import type {
  FromWorker,
  StorageJob,
  StorageJobKind,
  StorageJobResults,
  ToWorker,
  WalkedWire,
} from './storage-worker-protocol.js'

/** The worker's own V8 heap cap; a walk that needs more stops at 75% of it and keeps a floor. */
export const WORKER_HEAP_MB = 256
/** The worker exits after this long with nothing to do, and starts again on the next job. */
const IDLE_MS = 30_000
/** The lowest CPU priority, which also gives the worker the lowest best-effort disk priority. */
const NICE = 19
const STDERR_KEEP = 4096

interface Pending {
  name: string
  job: StorageJob
  timeoutMs: number
  /** The child the job went to; a job a child had started fails when that child stops. */
  child: ChildProcess | null
  started: boolean
  timer: ReturnType<typeof setTimeout> | null
  resolve: (result: unknown) => void
  reject: (error: Error) => void
  onSlice?: (walked: WalkedWire) => void
}

export interface StorageWorkerOptions {
  entry?: URL
  heapMb?: number
  log?: (line: string) => void
}

export interface RunOptions {
  /** How long the job may run once it starts before the worker is stopped from outside. */
  timeoutMs: number
  onSlice?: (walked: WalkedWire) => void
}

/** A job the caller cancelled, or that Seti dropped as it stopped; nothing failed. */
export class StorageJobCancelled extends Error {}

function exitReason(code: number | null, signal: NodeJS.Signals | null, stderr: string, heapMb: number): string {
  if (/heap out of memory|Allocation failed/i.test(stderr)) {
    return `it ran out of memory (cap ${String(heapMb)} MB)`
  }
  return signal === null ? `it exited with code ${String(code)}` : `it stopped on ${signal}`
}

/**
 * Runs storage jobs in one child process with its own heap cap and the lowest priority, so a
 * walk can never take the server's memory or event loop. The child runs one job at a time; a
 * crash fails only the jobs it had started, and the rest go to a fresh child.
 */
export class StorageWorker {
  private child: ChildProcess | null = null
  private readonly pending = new Map<number, Pending>()
  private nextId = 1
  private stderr = ''
  private idleTimer: ReturnType<typeof setTimeout> | null = null
  private readonly entry: URL
  private readonly heapMb: number
  private readonly log: (line: string) => void
  /** Jobs handed to a child so far, by kind. */
  readonly sent = new Map<StorageJobKind, number>()

  constructor(options: StorageWorkerOptions = {}) {
    this.entry = options.entry ?? new URL('./storage-child-entry.ts', import.meta.url)
    this.heapMb = options.heapMb ?? WORKER_HEAP_MB
    this.log = options.log ?? ((line) => process.stderr.write(line))
  }

  /** Whether any job waits or runs. */
  get busy(): boolean {
    return this.pending.size > 0
  }

  async run<K extends StorageJobKind>(
    name: string,
    job: Extract<StorageJob, { kind: K }>,
    options: RunOptions,
  ): Promise<StorageJobResults[K]> {
    const id = this.nextId
    this.nextId += 1
    const done = new Promise<unknown>((resolve, reject) => {
      const { timeoutMs } = options
      this.pending.set(id, { name, job, timeoutMs, child: null, started: false, timer: null, resolve, reject })
    })
    const entry = this.pending.get(id)
    if (entry !== undefined && options.onSlice !== undefined) {
      entry.onSlice = options.onSlice
    }
    this.send(id, job)
    return done as Promise<StorageJobResults[K]>
  }

  /** Cancels every job whose name `matches`; one running stops at its next check. */
  cancel(matches: (name: string) => boolean): void {
    for (const [id, entry] of this.pending) {
      if (matches(entry.name)) {
        this.settle(id)
        this.child?.send({ type: 'cancel', id } satisfies ToWorker)
        entry.reject(new StorageJobCancelled(`${entry.name} was cancelled`))
      }
    }
  }

  /** Stops the child; jobs waiting or running fail as cancelled. */
  stop(): void {
    this.cancel(() => true)
    this.child?.kill('SIGKILL')
    this.child = null
  }

  private send(id: number, job: StorageJob): void {
    this.clearIdle()
    const child = this.child?.connected === true ? this.child : this.spawn()
    const entry = this.pending.get(id)
    if (entry !== undefined) {
      entry.child = child
    }
    this.sent.set(job.kind, (this.sent.get(job.kind) ?? 0) + 1)
    child.send({ type: 'run', id, job } satisfies ToWorker)
  }

  private spawn(): ChildProcess {
    const child = fork(fileURLToPath(this.entry), [], {
      execArgv: [`--max-old-space-size=${String(this.heapMb)}`, '--expose-gc'],
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
      serialization: 'json',
    })
    this.child = child
    this.stderr = ''
    if (child.pid !== undefined) {
      try {
        os.setPriority(child.pid, NICE)
      } catch {
        // A host that refuses a lower priority still runs the worker, at the default priority.
      }
    }
    child.stderr?.on('data', (chunk: Buffer) => {
      this.stderr = (this.stderr + chunk.toString('utf8')).slice(-STDERR_KEEP)
    })
    child.on('message', (message: FromWorker) => {
      this.receive(message)
    })
    child.on('exit', (code, signal) => {
      this.exited(child, exitReason(code, signal, this.stderr, this.heapMb))
    })
    child.on('error', (error) => {
      child.kill('SIGKILL')
      this.exited(child, `it could not run: ${error.message}`)
    })
    return child
  }

  private receive(message: FromWorker): void {
    const entry = this.pending.get(message.id)
    if (entry === undefined) {
      return
    }
    if (message.type === 'start') {
      entry.started = true
      entry.timer = setTimeout(() => {
        this.log(`storage worker: ${entry.name} ran past ${String(entry.timeoutMs / 1000)} s; stopping the worker\n`)
        this.child?.kill('SIGKILL')
      }, entry.timeoutMs)
      entry.timer.unref()
      return
    }
    if (message.type === 'slice') {
      entry.onSlice?.(message.walked)
      return
    }
    this.settle(message.id)
    if (message.type === 'done') {
      entry.resolve(message.result)
    } else {
      entry.reject(new Error(`${entry.name} failed: ${message.error}`))
    }
  }

  /** Forgets a job and lets the child go once nothing is left. */
  private settle(id: number): void {
    const entry = this.pending.get(id)
    if (entry?.timer !== null && entry?.timer !== undefined) {
      clearTimeout(entry.timer)
    }
    this.pending.delete(id)
    if (this.pending.size === 0) {
      this.clearIdle()
      this.idleTimer = setTimeout(() => {
        const idle = this.child
        this.child = null
        idle?.disconnect()
      }, IDLE_MS)
      this.idleTimer.unref()
    }
  }

  private clearIdle(): void {
    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer)
      this.idleTimer = null
    }
  }

  private exited(child: ChildProcess, reason: string): void {
    if (this.child === child) {
      this.child = null
    }
    const unstarted: [number, StorageJob][] = []
    for (const [id, entry] of [...this.pending]) {
      if (entry.child !== child) {
        continue
      }
      if (!entry.started) {
        unstarted.push([id, entry.job])
        continue
      }
      this.log(`storage worker: ${entry.name} stopped the worker: ${reason}\n`)
      this.settle(id)
      entry.reject(new Error(`${entry.name} stopped the storage worker: ${reason}`))
    }
    for (const [id, job] of unstarted) {
      this.send(id, job)
    }
  }
}

/** The one worker every storage look goes through. */
export const storageWorker = new StorageWorker()
