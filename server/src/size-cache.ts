import path from 'node:path'
import type { FolderSize } from '@seti/shared'
import { memosBusy, memosSettled } from './background-memo.js'
import { FULL_CAPS, SIZE_CAPS, type WalkCaps } from './dir-size.js'
import { errorText } from './error-text.js'
import { within } from './path-within.js'
import { forgetRootsHolding } from './root-size.js'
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
/** A full map drops its oldest sizes until this many are left. */
const SIZES_KEEP = 45_000
/** A walk's floor is saved at most this often, so a restart shows it before the walk is done. */
const FLOOR_SAVE_MS = 60_000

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

/** Keeps work for a waiter until it ends, and logs its failure, which may have no waiter. */
function track(work: Promise<void>): void {
  inflight.add(work)
  void work
    .catch((e: unknown) => {
      process.stderr.write(`storage: saved sizes could not be changed: ${errorText(e)}\n`)
    })
    .finally(() => inflight.delete(work))
}

function rows(dir: string, walked: WalkedWire, at: number, ttl: number): StoredSize[] {
  const row = (where: string, size: FolderSize): StoredSize => ({ dir: where, ...size, at_ms: at, ttl_ms: ttl })
  return [row(dir, walked.size), ...walked.children.map(([name, size]) => row(path.join(dir, name), size))]
}

/** Drops the oldest sizes, here and saved, until the map holds `left` of them. */
function evictOldest(left: number): void {
  const oldest = [...sizes].sort(([, a], [, b]) => a.at - b.at).slice(0, Math.max(0, sizes.size - left))
  for (const [dir] of oldest) {
    sizes.delete(dir)
  }
  track(folderSizes.drop(oldest.map(([dir]) => dir)))
}

/** Keeps a walk's sizes; a full map drops its oldest, which are measured again when read. */
function keep(stored: readonly StoredSize[]): void {
  for (const { dir, bytes, files, capped, measured_at, at_ms, ttl_ms } of stored) {
    sizes.set(dir, { size: { bytes, files, capped, measured_at }, at: at_ms, ttl: ttl_ms })
  }
  if (sizes.size > SIZES_MAX) {
    evictOldest(SIZES_KEEP)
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

/** The folders directly in `dir` measured to the end and still standing, which a walk skips. */
function measuredWithin(dir: string, at: number): [string, FolderSize][] {
  const found: [string, FolderSize][] = []
  for (const [key, entry] of sizes) {
    if (path.dirname(key) === dir && !entry.size.capped && !stale(entry, at)) {
      found.push([path.basename(key), entry.size])
    }
  }
  return found
}

/**
 * Keeps a walk cut short by its time or the worker's heap: its floor shows, and each folder in it
 * is walked on its own, so the next walk of `dir` counts those and goes on from there.
 */
async function keepCut(dir: string, walked: WalkedWire, at: number): Promise<void> {
  const floor = rows(dir, { ...walked, children: [] }, at, RETRY_MS)
  keep(floor)
  await folderSizes.save(floor)
  for (const [name] of walked.children) {
    walkInBackground(path.join(dir, name))
  }
}

/** Keeps a walk's floor as it goes, and saves it now and then so a restart shows it too. */
function floorKeeper(dir: string, at: number): (partial: WalkedWire) => void {
  let saved = 0
  return (partial) => {
    if (sizes.get(dir)?.size.capped === false) {
      return
    }
    const floor = rows(dir, { ...partial, children: [] }, at, SIZE_TTL_MS)
    keep(floor)
    if (Date.now() - saved >= FLOOR_SAVE_MS) {
      saved = Date.now()
      track(folderSizes.save(floor.map((row) => ({ ...row, ttl_ms: 0 }))))
    }
  }
}

/** Walks a folder to the end in the worker; until it ends, a folder never measured shows a floor. */
function walkInBackground(dir: string): void {
  const at = Date.now()
  const lastFailed = failed.get(dir)
  if (!stale(sizes.get(dir), at) || walking.has(dir) || (lastFailed !== undefined && at - lastFailed < RETRY_MS)) {
    return
  }
  walking.add(dir)
  const caps = { entries: FULL_CAPS.entries, ms: FULL_CAPS.ms }
  const known = sizes.get(dir)?.size.capped === true ? measuredWithin(dir, at) : []
  track(
    storageWorker
      .run(
        `size ${dir}`,
        { kind: 'size', dir, caps, sliceEntries: SLICE_ENTRIES, known },
        { timeoutMs: FULL_TIMEOUT_MS, onSlice: floorKeeper(dir, at) },
      )
      .then(async (walked) => {
        failed.delete(dir)
        if (walked.size.capped) {
          await keepCut(dir, walked, Date.now())
          return
        }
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
  const job = {
    kind: 'size',
    dir,
    caps: { entries: caps.entries, ms: caps.ms },
    sliceEntries: null,
    known: [],
  } as const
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

/** A folder's last measured size however old, or null; it never starts a walk. */
export const lastSize = (dir: string): FolderSize | null => sizes.get(dir)?.size ?? null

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
  forgetRootsHolding(dir)
  storageWorker.cancel((name) => name === `size ${dir}` || name.startsWith(`size ${dir}${path.sep}`))
  track(folderSizes.forget(dir))
}
