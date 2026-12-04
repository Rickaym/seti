import path from 'node:path'
import type { FolderSize } from '@seti/shared'
import { FULL_CAPS, SIZE_CAPS, walkSize, type Walked, type WalkCaps } from './dir-size.js'
import { runJob } from './heap-watch.js'
import { within } from './owned-dirs.js'

/** How long a measured size stands at least before a read schedules it again; it shows meanwhile. */
const SIZE_TTL_MS = 10 * 60_000
/** A size stands this many times as long as its walk took, so large trees are walked rarely. */
const TTL_PER_WALK = 30
/** Entries a background walk reads before it rests as long as it worked, halving its disk use. */
const SLICE_ENTRIES = 20_000
const JOBS_MAX = 2000
const SIZES_MAX = 50_000

interface Job {
  key: string
  run: () => Promise<void>
}

/** One background job at a time, so measuring never competes with itself for the disk. */
const jobs: Job[] = []
const queued = new Set<string>()
let draining: Promise<void> | null = null

async function drain(): Promise<void> {
  for (let job = jobs.shift(); job !== undefined; job = jobs.shift()) {
    try {
      await runJob(`storage ${job.key}`, job.run)
    } catch (e) {
      process.stderr.write(`storage: ${job.key} failed: ${e instanceof Error ? e.message : String(e)}\n`)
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

/** Whether background jobs wait or run, so a reader knows to ask again. */
export const measuring = (): boolean => draining !== null

/** Resolves once the background queue is empty. */
export async function settled(): Promise<void> {
  while (draining !== null) {
    await draining
  }
}

interface Entry {
  size: FolderSize
  at: number
  /** How long it stands before a read measures it again. */
  ttl: number
}

const sizes = new Map<string, Entry>()

function keep(dir: string, size: FolderSize, at: number, ttl: number): void {
  if (sizes.size >= SIZES_MAX) {
    sizes.clear()
  }
  sizes.set(dir, { size, at, ttl })
}

function keepWalked(dir: string, walked: Walked, at: number, ttl: number): void {
  keep(dir, walked.size, at, ttl)
  for (const [name, size] of walked.children) {
    keep(path.join(dir, name), size, at, ttl)
  }
}

/** Walks a folder now, within `caps`, and keeps its size and its direct folders' sizes. */
export async function measureNow(dir: string, caps: WalkCaps = SIZE_CAPS): Promise<FolderSize> {
  const walked = await walkSize(dir, caps)
  keepWalked(dir, walked, Date.now(), SIZE_TTL_MS)
  return walked.size
}

const rest = async (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms).unref()
  })

/**
 * Walks a folder to the end, resting between slices; until it ends, a folder never measured shows
 * the floor so far. The size then stands for longer the longer the walk took.
 */
async function measureFully(dir: string): Promise<FolderSize> {
  const started = Date.now()
  const onSlice = (partial: Walked) => {
    if (!sizes.has(dir) || sizes.get(dir)?.size.capped === true) {
      keepWalked(dir, partial, started, SIZE_TTL_MS)
    }
  }
  const walked = await walkSize(dir, FULL_CAPS, Date.now, { sliceEntries: SLICE_ENTRIES, rest, onSlice })
  const at = Date.now()
  keepWalked(dir, walked, at, Math.max(SIZE_TTL_MS, (at - started) * TTL_PER_WALK))
  return walked.size
}

/** A folder's last measured size, or null; a missing or old one is measured in the background. */
export function cachedSize(dir: string, at = Date.now()): FolderSize | null {
  const entry = sizes.get(dir)
  if (entry === undefined || at - entry.at > entry.ttl) {
    schedule(`size:${dir}`, async () => {
      await measureFully(dir)
    })
  }
  return entry?.size ?? null
}

/** A size measured within its TTL, else one measured now; for what a removal frees. */
export async function freshSize(dir: string): Promise<FolderSize> {
  const entry = sizes.get(dir)
  return entry !== undefined && Date.now() - entry.at <= entry.ttl ? entry.size : measureNow(dir)
}

/** Larger first, an unmeasured size counting as nothing; a number sort's comparator. */
export const bySize = (a: FolderSize | null, b: FolderSize | null): number => (b?.bytes ?? 0) - (a?.bytes ?? 0)

/** Drops the sizes a removal made wrong: the folder, everything in it and every folder above it. */
export function forgetSizes(dir: string): void {
  for (const key of sizes.keys()) {
    if (within(key, dir) || within(dir, key)) {
      sizes.delete(key)
    }
  }
}

/** Values worked out in the same background queue, such as a Clean plan, kept for `ttlMs`. */
export class BackgroundMemo<T> {
  private readonly values = new Map<string, { value: T; at: number }>()
  private readonly name: string
  private readonly ttlMs: number

  constructor(name: string, ttlMs: number) {
    this.name = name
    this.ttlMs = ttlMs
  }

  /** The last value for `key`, or null; a missing or old one is worked out again in the background. */
  get(key: string, compute: () => Promise<T>, at = Date.now()): T | null {
    const entry = this.values.get(key)
    if (entry === undefined || at - entry.at > this.ttlMs) {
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
  }
}
