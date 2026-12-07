import { errorText } from './error-text.js'
import { runJob } from './heap-watch.js'

const JOBS_MAX = 2000

interface Job {
  key: string
  run: () => Promise<void>
}

/** One job at a time; each hands its looks into folders to the storage worker. */
const jobs: Job[] = []
const queued = new Set<string>()
let draining: Promise<void> | null = null

async function drain(): Promise<void> {
  for (let job = jobs.shift(); job !== undefined; job = jobs.shift()) {
    try {
      await runJob(`storage ${job.key}`, job.run)
    } catch (e) {
      process.stderr.write(`storage: ${job.key} failed: ${errorText(e)}\n`)
    } finally {
      queued.delete(job.key)
    }
  }
}

/** Queues a job unless the same one waits already; a full queue drops it until the next read. */
function schedule(key: string, run: () => Promise<void>): void {
  if (queued.has(key) || jobs.length >= JOBS_MAX) {
    return
  }
  queued.add(key)
  jobs.push({ key, run })
  draining ??= drain().finally(() => {
    draining = null
  })
}

/** Whether background values are being worked out. */
export const memosBusy = (): boolean => draining !== null

/** Resolves once the queue is empty. */
export async function memosSettled(): Promise<void> {
  while (draining !== null) {
    await draining
  }
}

/** Values worked out in the background, such as a Clean plan, kept for `ttlMs`. */
export class BackgroundMemo<T> {
  private readonly values = new Map<string, { value: T; at: number }>()
  /** When each value was last asked for in the background, so a failing one waits its turn too. */
  private readonly tried = new Map<string, number>()
  private readonly name: string
  private readonly ttlMs: number

  constructor(name: string, ttlMs: number) {
    this.name = name
    this.ttlMs = ttlMs
  }

  /**
   * The last value for `key`, or null; a missing or old one is worked out again in the background,
   * at most once per `ttlMs` however often it is read.
   */
  get(key: string, compute: () => Promise<T>, at = Date.now()): T | null {
    const entry = this.values.get(key)
    const tried = this.tried.get(key)
    if ((entry === undefined || at - entry.at > this.ttlMs) && (tried === undefined || at - tried > this.ttlMs)) {
      this.tried.set(key, at)
      schedule(`${this.name}:${key}`, async () => {
        this.values.set(key, { value: await compute(), at: Date.now() })
      })
    }
    return entry?.value ?? null
  }

  /** Whether a value for `key` was worked out, however old. */
  has(key: string): boolean {
    return this.values.has(key)
  }

  forget(key: string): void {
    this.values.delete(key)
    this.tried.delete(key)
  }
}

/**
 * One value worked out in the background: again when its signature changes, though not within
 * `gapMs` of the last try, or once `ttlMs` passed. Reads get the last value meanwhile.
 */
export class LatestMemo<T> {
  private latest: { value: T; signature: string; at: number } | null = null
  private tried: { signature: string; at: number } | null = null
  private readonly name: string
  private readonly ttlMs: number
  private readonly gapMs: number

  constructor(name: string, ttlMs: number, gapMs: number) {
    this.name = name
    this.ttlMs = ttlMs
    this.gapMs = gapMs
  }

  get(signature: string, compute: () => Promise<T>, at = Date.now()): T | null {
    const { latest, tried } = this
    const fresh = latest !== null && latest.signature === signature && at - latest.at <= this.ttlMs
    const waiting =
      tried !== null && (at - tried.at < this.gapMs || (tried.signature === signature && at - tried.at <= this.ttlMs))
    if (!fresh && !waiting) {
      this.tried = { signature, at }
      schedule(this.name, async () => {
        this.latest = { value: await compute(), signature, at: Date.now() }
      })
    }
    return latest?.value ?? null
  }

  forget(): void {
    this.latest = null
    this.tried = null
  }
}
