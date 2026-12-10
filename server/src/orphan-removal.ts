import type { OrphanRemoval, Task } from '@seti/shared'
import { audit } from './audit.js'
import { inBackground } from './background.js'
import { tasks } from './db.js'
import { refuseDelegates } from './ea-guard.js'
import { errorText } from './error-text.js'
import { owned, owners, type Owners } from './folder-owners.js'
import { forgetWorktree } from './git.js'
import { Batcher, Gate } from './job-gates.js'
import { unsavedBeforeRemoval } from './orphan-verdicts.js'
import { deleteDoomed, deleteLeftDoomed, doomOwnedDirs, type Doomed, type OwnedRoot } from './owned-dirs.js'
import { forgetSizes, lastSize } from './size-cache.js'
import { keptNow, lostRecords, orphanRootOf } from './storage-orphans.js'
import { folderClaims } from './store/folder-claims.js'
import { taskLocation, type WorktreeRecord } from './store/task-location.js'
import { ownedClones } from './work-clones.js'

/** Orphans checked for unsaved work at once, and folders deleted at once. */
export const REMOVALS_PARALLEL = 4
/** Who owns what and which tasks use which folders is read again after this long. */
const CONTEXT_MS = 2000
/** A finished removal stays readable this long, so the page shows what stayed and why. */
const FINISHED_KEEP_MS = 10 * 60_000
/** Removed orphans recorded in one audit entry. */
const AUDIT_PATHS_MAX = 25

const NOT_ORPHAN = 'it is not an orphan now'

interface Context {
  who: Owners
  all: Task[]
  records: Map<string, WorktreeRecord>
}

type Outcome = { refusal: string } | { bytes: number | null; record: boolean }

/** A folder its checks let go, to be moved aside, with what it measured last. */
interface Cleared {
  dir: string
  root: OwnedRoot
  bytes: number | null
}

async function readContext(): Promise<Context> {
  const [clones, all, records] = await Promise.all([ownedClones(), tasks.listAll(), lostRecords()])
  return { who: await owners([...clones.keys()]), all, records: new Map(records.map((r) => [r.dir, r])) }
}

/** The context, read again once it is older than CONTEXT_MS. */
function contextReader(): () => Promise<Context> {
  let last: { at: number; context: Promise<Context> } | null = null
  return async () => {
    if (last === null || Date.now() - last.at > CONTEXT_MS) {
      last = { at: Date.now(), context: readContext() }
    }
    return last.context
  }
}

async function dropRecord(record: WorktreeRecord): Promise<Outcome> {
  await forgetWorktree(record.repo_path, record.dir)
  await taskLocation.forgetWorktree(record.task_id, record.dir)
  return { bytes: null, record: true }
}

/**
 * Checks one named orphan again: whether it still is one, its path and last change, and unsaved
 * work. A worktree record goes at once; a folder that passes is cleared to be moved aside.
 */
async function checkOne(target: string, context: Context): Promise<Outcome | Cleared> {
  const record = context.records.get(target)
  if (record !== undefined) {
    return dropRecord(record)
  }
  const root = orphanRootOf(target)
  if (root === null || owned(target, context.who)) {
    return { refusal: NOT_ORPHAN }
  }
  const kept = keptNow(target, root, context.all) ?? (await unsavedBeforeRemoval(target)).reason
  return kept === null ? { dir: target, root, bytes: lastSize(target)?.bytes ?? null } : { refusal: kept }
}

async function deleteAside(doomed: Doomed, bytes: number | null): Promise<Outcome> {
  forgetSizes(doomed.from)
  await folderClaims.forget(doomed.from)
  const failed = await deleteDoomed(doomed).catch((e: unknown) => errorText(e))
  return failed === null ? { bytes, record: false } : { refusal: failed }
}

function outcomeWords({ bytes, record }: { bytes: number | null; record: boolean }): string {
  if (record) {
    return 'a record'
  }
  return bytes === null ? 'not measured' : `${String(bytes)} bytes`
}

/**
 * One removal in three stages: REMOVALS_PARALLEL checks at a time; folders they clear are moved
 * aside in batches, each batch against one fresh read of the processes, through owned-dirs; and
 * REMOVALS_PARALLEL deletes at a time. It also counts how far it got and audits what went.
 */
class Removal {
  readonly status: OrphanRemoval
  done: Promise<void> = Promise.resolve()
  private readonly queue: string[]
  private readonly removedPaths: string[] = []
  private readonly context = contextReader()
  private readonly aside = new Batcher<Cleared, Doomed | string>(async (items) =>
    doomOwnedDirs(items, (await this.context()).all),
  )
  private readonly deletes = new Gate(REMOVALS_PARALLEL)
  private moving: Promise<void>[] = []
  private unaudited = { lines: [] as string[], bytes: 0, refused: 0 }

  constructor(named: readonly string[]) {
    this.queue = [...named]
    this.status = {
      total: named.length,
      done: 0,
      removed: 0,
      freed_bytes: 0,
      unsized: 0,
      refused: [],
      pending: [...named],
      started_at: new Date().toISOString(),
      finished_at: null,
    }
  }

  start(onRemoved: (removed: readonly string[]) => void): this {
    this.done = this.run(onRemoved)
    return this
  }

  get running(): boolean {
    return this.status.finished_at === null
  }

  /** Takes more names while it runs; names it holds already are left out. */
  add(paths: readonly string[]): void {
    const fresh = paths.filter((p) => !this.status.pending.includes(p))
    this.queue.push(...fresh)
    this.status.pending.push(...fresh)
    this.status.total += fresh.length
  }

  view(): OrphanRemoval {
    return { ...this.status, refused: [...this.status.refused], pending: [...this.status.pending] }
  }

  private async run(onRemoved: (removed: readonly string[]) => void): Promise<void> {
    for (;;) {
      await Promise.all(Array.from({ length: REMOVALS_PARALLEL }, async () => this.drain()))
      await Promise.all(this.moving)
      this.moving = []
      await this.flushAudit()
      if (this.queue.length === 0) {
        this.status.finished_at = new Date().toISOString()
        onRemoved(this.removedPaths)
        return
      }
    }
  }

  private async drain(): Promise<void> {
    for (let next = this.queue.shift(); next !== undefined; next = this.queue.shift()) {
      const target = next
      const step = await this.context()
        .then(async (context) => checkOne(target, context))
        .catch((e: unknown) => ({ refusal: errorText(e) }))
      if ('root' in step) {
        this.moving.push(this.moveAndDelete(step))
      } else {
        this.status.done += 1
        await this.finish(target, step)
      }
    }
  }

  private async moveAndDelete(cleared: Cleared): Promise<void> {
    const doomed = await this.aside.add(cleared).catch((e: unknown) => errorText(e))
    this.status.done += 1
    const outcome =
      typeof doomed === 'string'
        ? { refusal: doomed }
        : await this.deletes.run(async () => deleteAside(doomed, cleared.bytes))
    await this.finish(cleared.dir, outcome)
  }

  private async finish(target: string, outcome: Outcome): Promise<void> {
    this.settle(target, outcome)
    if (this.unaudited.lines.length >= AUDIT_PATHS_MAX) {
      await this.flushAudit()
    }
  }

  private settle(target: string, outcome: Outcome): void {
    const { status } = this
    status.pending = status.pending.filter((p) => p !== target)
    if ('refusal' in outcome) {
      status.refused.push({ path: target, reason: outcome.refusal })
      this.unaudited.refused += 1
      return
    }
    status.removed += 1
    status.freed_bytes += outcome.bytes ?? 0
    status.unsized += outcome.bytes === null && !outcome.record ? 1 : 0
    this.removedPaths.push(target)
    this.unaudited.lines.push(`${target}: ${outcomeWords(outcome)}`)
    this.unaudited.bytes += outcome.bytes ?? 0
  }

  private async flushAudit(): Promise<void> {
    const { lines, bytes, refused } = this.unaudited
    if (lines.length === 0) {
      return
    }
    this.unaudited = { lines: [], bytes: 0, refused: 0 }
    await audit.record({
      actor: 'user',
      kind: 'system.orphans_removed',
      subject_type: 'system',
      summary: `Removed ${String(lines.length)} orphan(s), ${String(bytes)} bytes`,
      detail: { orphans: lines, removed: lines.length, freed_bytes: bytes, refused },
    })
  }
}

let latest: Removal | null = null

/**
 * Starts removing the named orphans on the server, REMOVALS_PARALLEL at a time, and answers at
 * once; one already running takes the new names. `onRemoved` hears at the end what went.
 */
export function startOrphanRemoval(
  paths: readonly string[],
  onRemoved: (removed: readonly string[]) => void,
): OrphanRemoval {
  refuseDelegates('remove orphan folders')
  const named = [...new Set(paths)]
  if (latest?.running === true) {
    latest.add(named)
    return latest.view()
  }
  const removal = new Removal(named).start(onRemoved)
  latest = removal
  inBackground('orphan removal', async () => removal.done)
  return removal.view()
}

/** The removal running now, or the last one if it finished within FINISHED_KEEP_MS. */
export function orphanRemoval(at = Date.now()): OrphanRemoval | null {
  const finished = latest?.status.finished_at ?? null
  if (latest === null || (finished !== null && at - Date.parse(finished) > FINISHED_KEEP_MS)) {
    return null
  }
  return latest.view()
}

/** Removes the named orphans and resolves once each one is removed or refused. */
export async function removeOrphans(
  paths: readonly string[],
  onRemoved: (removed: readonly string[]) => void = () => undefined,
): Promise<OrphanRemoval> {
  startOrphanRemoval(paths, onRemoved)
  while (latest?.running === true) {
    await latest.done
  }
  if (latest === null) {
    throw new Error('the removal did not start')
  }
  return latest.view()
}

/** Deletes what a removal cut short by a stop left aside, and records it. */
export async function finishLeftRemovals(): Promise<void> {
  const deleted = await deleteLeftDoomed()
  if (deleted.length === 0) {
    return
  }
  await audit.record({
    actor: 'system',
    kind: 'system.orphans_removed',
    subject_type: 'system',
    summary: `Finished removing ${String(deleted.length)} orphan(s) a stop cut short`,
    detail: { orphans: deleted.slice(0, AUDIT_PATHS_MAX), removed: deleted.length, freed_bytes: 0, refused: 0 },
  })
}
