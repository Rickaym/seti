import path from 'node:path'
import type { FolderSize } from '@seti/shared'
import { memosBusy, memosSettled } from './background-memo.js'
import { FULL_CAPS, SIZE_CAPS, type WalkCaps } from './dir-size.js'
import { errorText } from './error-text.js'
import { within } from './path-within.js'
import type { WalkedWire } from './storage-worker-protocol.js'
import { storageWorker, StorageJobCancelled } from './storage-worker.js'
import { folderSizes, type StoredSize } from './store/folder-sizes.js'

/** How long a measured size stands at least before a read schedules it again; it shows meanwhile. */
const SIZE_TTL_MS = 10 * 60_000
/** A size stands this many times as long as its walk took, so large trees are walked rarely. */
const TTL_PER_WALK = 30
/** Entries a background walk reads before it rests as long as it worked, halving its disk use. */
const SLICE_ENTRIES = 20_000
/** A failed walk is not tried again for this long, however often its folder is read. */
const RETRY_MS = 10 * 60_000
/** A background walk works within its cap and rests as long again; past this it is stopped. */
const FULL_TIMEOUT_MS = FULL_CAPS.ms * 3
const SIZES_MAX = 50_000

interface Entry {
  size: FolderSize
  at: number
  /** How long it stands before a read measures it again. */
  ttl: number
}

const sizes = new Map<string, Entry>()
/** Folders with a background walk waiting or running, each walked once at a time. */
const walking = new Set<string>()
const failed = new Map<string, number>()
/** Walks and the saving of their results, which a test or a reader can wait for. */
const inflight = new Set<Promise<void>>()
let loaded = false
let loading: Promise<void> | null = null

function track(work: Promise<void>): void {
  inflight.add(work)
  void work.finally(() => inflight.delete(work))
}

function rows(dir: string, walked: WalkedWire, at: number, ttl: number): StoredSize[] {
  const row = (where: string, size: FolderSize): StoredSize => ({ dir: where, ...size, at_ms: at, ttl_ms: ttl })
  return [row(dir, walked.size), ...walked.children.map(([name, size]) => row(path.join(dir, name), size))]
}

/** Keeps a walk's sizes; a full map starts again, as sizes are measured afresh when read. */
function keep(stored: readonly StoredSize[]): void {
  if (sizes.size + stored.length > SIZES_MAX) {
    sizes.clear()
    track(folderSizes.clear())
  }
  for (const { dir, bytes, files, capped, measured_at, at_ms, ttl_ms } of stored) {
    sizes.set(dir, { size: { bytes, files, capped, measured_at }, at: at_ms, ttl: ttl_ms })
  }
}

/** Keeps a finished walk's sizes, and saves them so a restart does not walk the folder again. */
async function keepFinished(dir: string, walked: WalkedWire, at: number, ttl: number): Promise<void> {
  const stored = rows(dir, walked, at, ttl)
  keep(stored)
  await folderSizes.save(stored)
}

/** Reads the sizes saved before a restart; a read before that schedules nothing. */
async function loadSizes(): Promise<void> {
  try {
    keep(await folderSizes.all())
  } finally {
    loaded = true
  }
}

function whenLoaded(then: () => void): void {
  if (loaded) {
    then()
    return
  }
  loading ??= loadSizes().catch((e: unknown) => {
    process.stderr.write(`storage: saved sizes could not be read: ${errorText(e)}\n`)
  })
  track(loading.then(then))
}

const stale = (entry: Entry | undefined, at: number) => entry === undefined || at - entry.at > entry.ttl

/** Walks a folder to the end in the worker; until it ends, a folder never measured shows a floor. */
function walkInBackground(dir: string): void {
  const at = Date.now()
  const lastFailed = failed.get(dir)
  if (!stale(sizes.get(dir), at) || walking.has(dir) || (lastFailed !== undefined && at - lastFailed < RETRY_MS)) {
    return
  }
  walking.add(dir)
  const onSlice = (partial: WalkedWire) => {
    if (sizes.get(dir)?.size.capped !== false) {
      keep(rows(dir, partial, at, SIZE_TTL_MS))
    }
  }
  const caps = { entries: FULL_CAPS.entries, ms: FULL_CAPS.ms }
  track(
    storageWorker
      .run(
        `size ${dir}`,
        { kind: 'size', dir, caps, sliceEntries: SLICE_ENTRIES },
        { timeoutMs: FULL_TIMEOUT_MS, onSlice },
      )
      .then(async (walked) => {
        failed.delete(dir)
        await keepFinished(dir, walked, Date.now(), Math.max(SIZE_TTL_MS, walked.took_ms * TTL_PER_WALK))
      })
      .catch((e: unknown) => {
        if (failed.size >= SIZES_MAX) {
          failed.clear()
        }
        if (!(e instanceof StorageJobCancelled)) {
          failed.set(dir, Date.now())
        }
      })
      .finally(() => walking.delete(dir)),
  )
}

/** Walks a folder now in the worker, within `caps`, and keeps its size and its direct folders'. */
export async function measureNow(dir: string, caps: WalkCaps = SIZE_CAPS): Promise<FolderSize> {
  const job = { kind: 'size', dir, caps: { entries: caps.entries, ms: caps.ms }, sliceEntries: null } as const
  const walked = await storageWorker.run(`size now ${dir}`, job, { timeoutMs: caps.ms * 3 })
  await keepFinished(dir, walked, Date.now(), SIZE_TTL_MS)
  return walked.size
}

/** A folder's last measured size, or null; a missing or old one is measured in the background. */
export function cachedSize(dir: string, at = Date.now()): FolderSize | null {
  const entry = sizes.get(dir)
  if (stale(entry, at)) {
    whenLoaded(() => {
      walkInBackground(dir)
    })
  }
  return entry?.size ?? null
}

/** A size measured within its TTL, else one measured now; for what a removal frees. */
export async function freshSize(dir: string): Promise<FolderSize> {
  const entry = sizes.get(dir)
  return entry !== undefined && !stale(entry, Date.now()) ? entry.size : measureNow(dir)
}

/** Whether sizes are being walked or worked out, so a reader knows to ask again soon. */
export const measuring = (): boolean => inflight.size > 0 || storageWorker.busy || memosBusy()

/** Resolves once nothing is walked or worked out any more. */
export async function settled(): Promise<void> {
  while (inflight.size > 0 || memosBusy()) {
    await Promise.all([...inflight, memosSettled()])
  }
}

/** Larger first, an unmeasured size counting as nothing; a number sort's comparator. */
export const bySize = (a: FolderSize | null, b: FolderSize | null): number => (b?.bytes ?? 0) - (a?.bytes ?? 0)

/** Drops the sizes a removal made wrong: the folder, everything in it and every folder above it. */
export function forgetSizes(dir: string): void {
  for (const key of sizes.keys()) {
    if (within(key, dir) || within(dir, key)) {
      sizes.delete(key)
      failed.delete(key)
    }
  }
  failed.delete(dir)
  storageWorker.cancel((name) => name === `size ${dir}` || name.startsWith(`size ${dir}${path.sep}`))
  track(folderSizes.forget(dir))
}
