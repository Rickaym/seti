import { formatBytes, ROOT_SOFT_QUOTA_BYTES, type FolderSize, type RootStorage } from '@seti/shared'
import { audit } from './audit.js'
import { FULL_CAPS } from './dir-size.js'
import { errorText } from './error-text.js'
import { within } from './path-within.js'
import { ROOT_SPLIT } from './root-split.js'
import type { WalkedWire } from './storage-worker-protocol.js'
import { storageWorker, StorageJobCancelled } from './storage-worker.js'
import { rootSizes, type StoredRoot } from './store/root-sizes.js'

/** A root's walk stands at least this long, or 30 times as long as it took, as folder sizes do. */
const ROOT_TTL_MS = 10 * 60_000
const TTL_PER_WALK = 30
/** A failed or cut walk of a root is not tried again for this long. */
const RETRY_MS = 10 * 60_000
const SLICE_ENTRIES = 20_000

/** An agent's root as Seti reads it: the id and title its audit names, and the folder. */
export interface RootOwner {
  id: string
  title: string
  root: string
}

interface Entry {
  stored: StoredRoot
  /** Whether a walk ended on it, so a later walk over the quota is no crossing. */
  over: boolean
}

const roots = new Map<string, Entry>()
const walking = new Set<string>()
const failed = new Map<string, number>()
const inflight = new Set<Promise<void>>()
let loading: Promise<void> | null = null

function track(work: Promise<void>): void {
  inflight.add(work)
  void work.finally(() => inflight.delete(work))
}

const sizeOf = (stored: StoredRoot): FolderSize => ({
  bytes: stored.bytes,
  files: stored.files,
  capped: stored.capped,
  measured_at: stored.measured_at,
})

/** Whether the walk found the root over its soft quota; a floor over it counts. */
export const overQuota = (stored: StoredRoot) => stored.bytes > ROOT_SOFT_QUOTA_BYTES

function toStored(root: string, walked: WalkedWire, at: number, ttl: number): StoredRoot {
  const biggest = (walked.split?.biggest ?? []).map(([path, bytes]) => ({ path, bytes }))
  return {
    root,
    ...walked.size,
    rebuildable_bytes: walked.split?.rebuildable_bytes ?? 0,
    biggest,
    at_ms: at,
    ttl_ms: ttl,
  }
}

/** Audits a root's walk that found it over the soft quota when the walk before did not. */
async function auditCrossing(owner: RootOwner, row: StoredRoot): Promise<void> {
  await audit.record({
    actor: 'system',
    kind: 'task.storage_over_quota',
    subject_type: 'task',
    subject_id: owner.id,
    summary: `Agent "${owner.title}" holds ${formatBytes(row.bytes)} in ${owner.root}, over the ${formatBytes(ROOT_SOFT_QUOTA_BYTES)} soft quota`,
    detail: {
      root: owner.root,
      bytes: row.bytes,
      quota_bytes: ROOT_SOFT_QUOTA_BYTES,
      biggest: row.biggest.map((folder) => `${folder.path}: ${String(folder.bytes)} bytes`),
    },
  })
}

async function keep(owner: RootOwner, row: StoredRoot): Promise<void> {
  const before = roots.get(owner.root)
  const over = overQuota(row)
  roots.set(owner.root, { stored: row, over })
  await rootSizes.save(row)
  if (over && before?.over !== true) {
    await auditCrossing(owner, row)
  }
}

/** Keeps a walk's floor while it runs, unless an ended walk's size shows already. */
function floorKeeper(root: string, at: number): (partial: WalkedWire) => void {
  return (partial) => {
    const last = roots.get(root)
    if (last === undefined || last.stored.capped) {
      roots.set(root, { stored: toStored(root, partial, at, ROOT_TTL_MS), over: last?.over ?? false })
    }
  }
}

/** Walks the root in the storage worker's background lane, resting between slices. */
function walkRoot(owner: RootOwner): void {
  const { root } = owner
  walking.add(root)
  const caps = { entries: FULL_CAPS.entries, ms: FULL_CAPS.ms }
  const job = { kind: 'size', dir: root, caps, sliceEntries: SLICE_ENTRIES, known: [], split: ROOT_SPLIT } as const
  const options = { timeoutMs: FULL_CAPS.ms * 3, onSlice: floorKeeper(root, Date.now()) }
  track(
    storageWorker
      .run(`size ${root}`, job, options)
      .then(async (walked) => {
        failed.delete(root)
        const ttl = walked.size.capped ? RETRY_MS : Math.max(ROOT_TTL_MS, walked.took_ms * TTL_PER_WALK)
        await keep(owner, toStored(root, walked, Date.now(), ttl))
      })
      .catch((e: unknown) => {
        if (!(e instanceof StorageJobCancelled)) {
          failed.set(root, Date.now())
          process.stderr.write(`storage: the walk of ${root} failed: ${errorText(e)}\n`)
        }
      })
      .finally(() => walking.delete(root)),
  )
}

async function load(): Promise<void> {
  try {
    for (const row of await rootSizes.all()) {
      roots.set(row.root, { stored: row, over: overQuota(row) && !row.capped })
    }
  } catch (e) {
    process.stderr.write(`storage: saved root sizes could not be read: ${errorText(e)}\n`)
  }
}

const stale = (entry: Entry | undefined, at: number, minAgeMs: number) =>
  entry === undefined || at - entry.stored.at_ms > Math.max(entry.stored.ttl_ms, minAgeMs)

/**
 * The root's last walk, or null; a missing one, or one older than its TTL and `minAgeMs`, is
 * walked again in the background. A read never waits for a walk.
 */
export function rootMeasure(owner: RootOwner, at = Date.now(), minAgeMs = 0): StoredRoot | null {
  const entry = roots.get(owner.root)
  const lastFailed = failed.get(owner.root)
  const due = stale(entry, at, minAgeMs) && !walking.has(owner.root)
  if (due && (lastFailed === undefined || at - lastFailed >= RETRY_MS)) {
    loading ??= load()
    track(
      loading.then(() => {
        if (stale(roots.get(owner.root), Date.now(), minAgeMs) && !walking.has(owner.root)) {
          walkRoot(owner)
        }
      }),
    )
  }
  return entry?.stored ?? null
}

/** The root as Storage shows it, from its last walk. */
export function rootStorage(owner: RootOwner): RootStorage {
  const last = rootMeasure(owner)
  return {
    path: owner.root,
    size: last === null ? null : sizeOf(last),
    rebuildable_bytes: last?.rebuildable_bytes ?? null,
    over_quota: last !== null && overQuota(last),
    biggest: last?.biggest ?? [],
  }
}

/** Marks the walk of every root holding `dir` as run out, so the next read walks it again. */
export function forgetRootsHolding(dir: string): void {
  for (const [root, entry] of roots) {
    if (within(dir, root)) {
      roots.set(root, { ...entry, stored: { ...entry.stored, ttl_ms: 0, at_ms: 0 } })
    }
  }
}

/** Resolves once no root is loaded or walked any more. */
export async function rootsSettled(): Promise<void> {
  while (inflight.size > 0) {
    await Promise.all([...inflight])
  }
}

/** The one line an agent over its soft quota reads: its root's size and its three biggest folders. */
export function quotaLine(row: StoredRoot): string {
  const named = row.biggest.map((folder) => `${folder.path} (${formatBytes(folder.bytes)})`)
  const biggest = named.length === 0 ? '' : `; the biggest folders in it are ${named.join(', ')}`
  return (
    `Seti: your root ${row.root} holds ${row.capped ? 'at least ' : ''}${formatBytes(row.bytes)}, over the ` +
    `${formatBytes(ROOT_SOFT_QUOTA_BYTES)} soft quota${biggest}. Remove what you no longer need.`
  )
}
