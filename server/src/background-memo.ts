import { errorText } from './error-text.js'
import { runJob } from './heap-watch.js'

const JOBS_MAX = 2000

interface Job {
  key: string
  run: () => Promise<void>
}

/**
 * Background jobs run `parallel` at a time; each hands its looks into folders to the storage
 * worker. A lane of its own keeps short safety checks from waiting behind long plans.
 */
export class JobLane {
  private readonly jobs: Job[] = []
  private readonly queued = new Set<string>()
  private readonly runners = new Set<Promise<void>>()
  /** Runners still taking jobs; one stops counting the moment it finds the queue empty. */
  private active = 0
  private readonly parallel: number

  constructor(parallel = 1) {
    this.parallel = parallel
    lanes.add(this)
  }

  get busy(): boolean {
    return this.runners.size > 0
  }

  /** Queues a job unless the same one waits already; a full queue drops it until the next read. */
  schedule(key: string, run: () => Promise<void>): void {
    if (this.queued.has(key) || this.jobs.length >= JOBS_MAX) {
      return
    }
    this.queued.add(key)
    this.jobs.push({ key, run })
    while (this.active < this.parallel && this.jobs.length > 0) {
      this.active += 1
      const runner: Promise<void> = this.drain().finally(() => this.runners.delete(runner))
      this.runners.add(runner)
    }
  }

  async settled(): Promise<void> {
    while (this.runners.size > 0) {
      await Promise.all([...this.runners])
    }
  }

  private async drain(): Promise<void> {
    for (let job = this.jobs.shift(); job !== undefined; job = this.jobs.shift()) {
      try {
        await runJob(`storage ${job.key}`, job.run)
      } catch (e) {
        process.stderr.write(`storage: ${job.key} failed: ${errorText(e)}\n`)
      } finally {
        this.queued.delete(job.key)
      }
    }
    this.active -= 1
  }
}

const lanes = new Set<JobLane>()

/** The lane for plans and looks into the roots, one job at a time. */
const shared = new JobLane()

/** Whether background values are being worked out. */
export const memosBusy = (): boolean => [...lanes].some((lane) => lane.busy)

/** Resolves once every lane is empty. */
export async function memosSettled(): Promise<void> {
  while (memosBusy()) {
    await Promise.all([...lanes].map(async (lane) => lane.settled()))
  }
}

/** Values worked out in the background, such as a Clean plan, kept for `ttlMs`. */
export class BackgroundMemo<T> {
  private readonly values = new Map<string, { value: T; at: number }>()
  /** When each value was last asked for in the background, so a failing one waits its turn too. */
  private readonly tried = new Map<string, number>()
  private readonly name: string
  private readonly ttlMs: number
  private readonly lane: JobLane

  constructor(name: string, ttlMs: number, lane: JobLane = shared) {
    this.name = name
    this.ttlMs = ttlMs
    this.lane = lane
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
      this.lane.schedule(`${this.name}:${key}`, async () => {
        this.values.set(key, { value: await compute(), at: Date.now() })
      })
    }
    return entry?.value ?? null
  }

  /** The last value for `key`, however old, without working it out again. */
  peek(key: string): T | null {
    return this.values.get(key)?.value ?? null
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
  private readonly lane: JobLane

  constructor(name: string, ttlMs: number, gapMs: number, lane: JobLane = shared) {
    this.name = name
    this.ttlMs = ttlMs
    this.gapMs = gapMs
    this.lane = lane
  }

  get(signature: string, compute: () => Promise<T>, at = Date.now()): T | null {
    const { latest, tried } = this
    const fresh = latest !== null && latest.signature === signature && at - latest.at <= this.ttlMs
    const waiting =
      tried !== null && (at - tried.at < this.gapMs || (tried.signature === signature && at - tried.at <= this.ttlMs))
    if (!fresh && !waiting) {
      this.tried = { signature, at }
      this.lane.schedule(this.name, async () => {
        this.latest = { value: await compute(), signature, at: Date.now() }
      })
    }
    return latest?.value ?? null
  }

  /** Whether the last value was worked out for another signature, or none was yet. */
  behind(signature: string): boolean {
    return this.latest?.signature !== signature
  }

  /** Changes the last value to what a caller knows changed, and works it out again on the next read. */
  revise(change: (value: T) => T): void {
    if (this.latest !== null) {
      this.latest = { value: change(this.latest.value), signature: this.latest.signature, at: 0 }
    }
    this.tried = null
  }
}
