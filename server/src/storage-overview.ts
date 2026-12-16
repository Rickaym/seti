import type {
  AgentStorage,
  AgentStorageState,
  FolderSize,
  Orphan,
  OrphanRemoval,
  StorageOverview,
  Task,
} from '@seti/shared'
import { BackgroundMemo, JobLane, LatestMemo } from './background-memo.js'
import { tasks } from './db.js'
import { diskHealthWithin } from './disk-watch.js'
import { dockerUsage } from './docker-usage.js'
import { orphanRemoval } from './orphan-removal.js'
import { cachedWork } from './orphan-verdicts.js'
import { previewRootMove } from './root-move-plan.js'
import { rootStorage } from './root-size.js'
import { isRunning } from './runner.js'
import { bySize, cachedSize, measuring } from './size-cache.js'
import { planClean } from './storage-clean.js'
import { agentFolders, type KnownFolders } from './storage-folders.js'
import { findOrphans, publicOrphan, rootsSignature, scanRoots, type OrphanLooks } from './storage-orphans.js'
import { cloneSweep } from './store/clone-sweep.js'
import { trashItems } from './store/dream-proposals.js'
import { modDocuments } from './store/mod-documents.js'
import { staleClones, type StaleList } from './store/stale-clones.js'
import { nightlyCleanOff, storageSettings } from './store/storage.js'
import { taskLocation } from './store/task-location.js'
import { clonesByTask } from './work-clones.js'

const PLAN_TTL_MS = 10 * 60_000
const LOOK_TTL_MS = 60_000
/** A change in Seti's roots asks for a new look, but not sooner than this after the last. */
const LOOK_GAP_MS = 3000
/** Opening Storage reads the disks afresh when the last reading is older than this. */
const DISK_FRESH_MS = 60_000
/** Storage states what the nightly clean freed over this long. */
const WEEK_MS = 7 * 24 * 60 * 60_000
/** The reasons a finished clone stays, which Storage lists per agent for the last night. */
const KEPT_WHYS = ['unsaved work', 'in use', 'main checkout', 'changed today', 'not checked']
/** How many of an agent's stale clones its row names, oldest first. */
const STALE_SHOWN = 20

/** Each agent's rebuildable folders, worked out in the background, since that walks and runs git. */
const plans = new BackgroundMemo<PlanLook>('plan', PLAN_TTL_MS)

/** A plan as the overview keeps it: each target, a file's size kept, and a moved root's grace. */
interface PlanLook {
  targets: { dir: string; fileBytes: number | null }[]
  keptUntil: string | null
}

async function lookAtPlan(task: Task): Promise<PlanLook> {
  const { plan, files } = await planClean(task)
  const targets = plan.targets.map(({ dir, bytes }) => ({ dir, fileBytes: files.has(dir) ? (bytes ?? 0) : null }))
  return { targets, keptUntil: plan.kept_until }
}

const targetSize = ({ dir, fileBytes }: PlanLook['targets'][number]): FolderSize | null =>
  fileBytes === null ? cachedSize(dir) : { bytes: fileBytes, files: 1, capped: false, measured_at: null }
interface Looks {
  scanned: OrphanLooks['scanned']
  clones: Map<string, string[]>
}

const orphanLooks = (looks: Looks): OrphanLooks => ({
  scanned: looks.scanned,
  clones: [...looks.clones.values()].flat(),
})

/** The claimed clones by agent and the folders in Seti's roots, read apart from plans. */
const looks = new LatestMemo<Looks>('looks', LOOK_TTL_MS, LOOK_GAP_MS, new JobLane())

/** Looks into the roots, and queues each orphan's work check now so the next read has it. */
async function lookIntoRoots(): Promise<Looks> {
  const found = { clones: await clonesByTask(), scanned: await scanRoots() }
  await findOrphans(cachedWork, orphanLooks(found))
  return found
}

/** Drops what a Clean made wrong, so the next read works it out again. */
export function forgetStorage(taskId: string): void {
  plans.forget(taskId)
}

/** Drops removed orphans from the last look into the roots, and looks again on the next read. */
export function forgetOrphanLooks(removed: readonly string[]): void {
  const gone = new Set(removed)
  looks.revise((last) => ({ ...last, scanned: last.scanned.filter((entry) => !gone.has(entry.dir)) }))
}

/** The sum of sizes, a floor when any was capped or is not measured yet; null when none is. */
export function sumSizes(sizes: readonly (FolderSize | null)[]): FolderSize | null {
  const known = sizes.filter((size) => size !== null)
  if (known.length === 0 && sizes.length > 0) {
    return null
  }
  const stamps = known
    .flatMap((size) => (size.measured_at === null ? [] : [size.measured_at]))
    .sort((a, b) => a.localeCompare(b))
  return {
    bytes: known.reduce((sum, size) => sum + size.bytes, 0),
    files: known.reduce((sum, size) => sum + size.files, 0),
    capped: known.length < sizes.length || known.some((size) => size.capped),
    measured_at: stamps[0] ?? null,
  }
}

function stateOf(task: Task): AgentStorageState {
  if (task.archived_at !== null) {
    return 'archived'
  }
  return task.status === 'running' || isRunning(task.id) ? 'running' : 'idle'
}

/** What the nightly clean did and does for each agent: freed, kept, left out and left to it. */
interface Nightly {
  freed: Map<string | null, number>
  kept: Map<string, { why: string; count: number }[]>
  off: { tasks: Set<string>; workspaces: Set<string> }
  stale: Map<string, StaleList>
}

function nightlyOut(task: Task, off: Nightly['off']): AgentStorage['nightly_out'] {
  if (off.tasks.has(task.id)) {
    return 'agent'
  }
  return off.workspaces.has(task.workspace_id) ? 'workspace' : null
}

/** An agent's stale clones as its row lists them. */
function staleOf(list: StaleList | undefined): Pick<AgentStorage, 'stale_clones' | 'stale_clone_count'> {
  const rows = list?.rows ?? []
  return {
    stale_clones: rows.map((row) => ({ path: row.path, kept: row.kept, born_at: new Date(row.born_ms).toISOString() })),
    stale_clone_count: list?.total ?? 0,
  }
}

async function agentStorage(task: Task, known: KnownFolders, nightly: Nightly): Promise<AgentStorage> {
  const root = typeof task.root === 'string' ? rootStorage({ id: task.id, title: task.title, root: task.root }) : null
  const folders = (await agentFolders(task, known)).map((folder) => ({
    kind: folder.kind,
    path: folder.path,
    size: folder.kind === 'root' && root !== null ? root.size : cachedSize(folder.path),
    owned: folder.owned !== null,
  }))
  const look = plans.get(task.id, async () => lookAtPlan(task))
  const targets = look?.targets ?? null
  const rebuildable = targets === null ? null : sumSizes(targets.map(targetSize))
  return {
    task_id: task.id,
    title: task.title,
    workspace_id: task.workspace_id,
    state: stateOf(task),
    last_activity: task.updated_at,
    size: sumSizes(folders.map((folder) => folder.size)),
    rebuildable_bytes: targets !== null && targets.length === 0 ? 0 : (rebuildable?.bytes ?? null),
    folders,
    root,
    clean_kept_until: look?.keptUntil ?? null,
    move: await previewRootMove(task),
    nightly_freed_week_bytes: nightly.freed.get(task.id) ?? 0,
    nightly_out: nightlyOut(task, nightly.off),
    nightly_kept: nightly.kept.get(task.id) ?? [],
    ...staleOf(nightly.stale.get(task.id)),
  }
}

/**
 * Orphans from the last look into the roots, none until the first look ends. Those a removal
 * still works on are left out, and those it refused show why.
 */
async function listedOrphans(found: Looks | null, removal: OrphanRemoval | null): Promise<Orphan[]> {
  if (found === null) {
    return []
  }
  const pending = new Set(removal?.pending)
  const refused = new Map(removal?.refused.map((refusal) => [refusal.path, refusal.reason]))
  return (await findOrphans(cachedWork, orphanLooks(found)))
    .filter((orphan) => !pending.has(orphan.path))
    .map((orphan) => {
      const reason = orphan.kept === null ? refused.get(orphan.path) : undefined
      return publicOrphan(reason === undefined ? orphan : { ...orphan, kept: reason })
    })
}

/**
 * Every agent's folders with sizes, the orphans and the disk, from what is measured so far. It
 * only reads; each look it needs runs in the background once per its interval.
 */
export async function storageOverview(): Promise<StorageOverview> {
  const worktrees = await taskLocation.worktreeDirsByTask()
  const signature = await rootsSignature()
  const found = looks.get(signature, lookIntoRoots)
  const behind = looks.behind(signature)
  const clones = found?.clones ?? new Map<string, string[]>()
  const nightly: Nightly = {
    freed: await cloneSweep.freedSince(new Date(Date.now() - WEEK_MS).toISOString()),
    kept: await cloneSweep.keptLastNight(KEPT_WHYS),
    off: await nightlyCleanOff.get(),
    stale: await staleClones.byTask(STALE_SHOWN),
  }
  const agents = await Promise.all(
    (await tasks.listAll()).map(async (task) =>
      agentStorage(task, { worktrees: worktrees.get(task.id) ?? [], clones: clones.get(task.id) ?? [] }, nightly),
    ),
  )
  agents.sort((a, b) => {
    const order = bySize(a.size, b.size)
    return order !== 0 ? order : a.title.localeCompare(b.title)
  })
  const removal = orphanRemoval()
  const orphans = await listedOrphans(found, removal)
  const counted = new Map<string, FolderSize | null>()
  const folders = orphans.filter((orphan) => orphan.kind === 'folder')
  for (const item of [...agents.flatMap((agent) => agent.folders), ...folders]) {
    counted.set(item.path, item.size)
  }
  const total = sumSizes([...counted.values()])
  const trash = await trashItems.bytes()
  const health = await diskHealthWithin(DISK_FRESH_MS)
  return {
    health,
    total_bytes: (total?.bytes ?? 0) + trash,
    trash_bytes: trash,
    mod_documents_bytes: await modDocuments.totalBytes(),
    nightly_freed_week_bytes: [...nightly.freed.values()].reduce((sum, bytes) => sum + bytes, 0),
    total_capped: total === null || total.capped,
    rebuildable_bytes: agents.reduce((sum, agent) => sum + (agent.rebuildable_bytes ?? 0), 0),
    agents,
    orphans,
    measuring: measuring() || behind,
    unmeasured: [...counted.values()].filter((size) => size === null).length,
    schedule: await storageSettings.get(),
    docker: await dockerUsage(health.disks),
    removal,
  }
}
