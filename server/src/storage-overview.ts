import type { AgentStorage, AgentStorageState, FolderSize, StorageOverview, Task } from '@seti/shared'
import { BackgroundMemo, LatestMemo } from './background-memo.js'
import { tasks } from './db.js'
import { diskHealthWithin } from './disk-watch.js'
import { dockerUsage } from './docker-usage.js'
import { isRunning } from './runner.js'
import { bySize, cachedSize, measuring } from './size-cache.js'
import { planClean } from './storage-clean.js'
import { agentFolders, type KnownFolders } from './storage-folders.js'
import {
  findOrphans,
  publicOrphan,
  rootsSignature,
  scanRoots,
  workNow,
  type OrphanLooks,
  type WorkCheck,
} from './storage-orphans.js'
import { trashItems } from './store/dream-proposals.js'
import { modDocuments } from './store/mod-documents.js'
import { storageSettings } from './store/storage.js'
import { taskLocation } from './store/task-location.js'
import { clonesByTask } from './work-clones.js'

const PLAN_TTL_MS = 10 * 60_000
const WORK_CHECK_TTL_MS = 2 * 60_000
const LOOK_TTL_MS = 60_000
/** A change in Seti's roots asks for a new look, but not sooner than this after the last. */
const LOOK_GAP_MS = 3000
/** Opening Storage reads the disks afresh when the last reading is older than this. */
const DISK_FRESH_MS = 60_000

/** Each agent's rebuildable folders, worked out in the background, since that walks and runs git. */
const plans = new BackgroundMemo<string[]>('plan', PLAN_TTL_MS)
/** Whether an orphan holds work git has not saved, checked in the background since it runs git. */
const workChecks = new BackgroundMemo<{ reason: string | null }>('work', WORK_CHECK_TTL_MS)

const cachedWork: WorkCheck = async (dir) =>
  Promise.resolve(
    workChecks.get(dir, async () => ({ reason: await workNow(dir) }))?.reason ??
      (workChecks.has(dir) ? null : 'it is being checked for unsaved work'),
  )

interface Looks {
  scanned: OrphanLooks['scanned']
  clones: Map<string, string[]>
}

const orphanLooks = (looks: Looks): OrphanLooks => ({
  scanned: looks.scanned,
  clones: [...looks.clones.values()].flat(),
})

/** The claimed clones by agent and the folders in Seti's roots, read by the storage worker. */
const looks = new LatestMemo<Looks>('looks', LOOK_TTL_MS, LOOK_GAP_MS)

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

/** Drops the looks into the roots after orphans were removed, so the list shows them gone. */
export function forgetOrphanLooks(): void {
  looks.forget()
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

async function agentStorage(task: Task, known: KnownFolders): Promise<AgentStorage> {
  const folders = (await agentFolders(task, known)).map((folder) => ({
    kind: folder.kind,
    path: folder.path,
    size: cachedSize(folder.path),
    owned: folder.owned !== null,
  }))
  const targets = plans.get(task.id, async () => (await planClean(task)).plan.targets.map((target) => target.dir))
  const rebuildable = targets === null ? null : sumSizes(targets.map((dir) => cachedSize(dir)))
  return {
    task_id: task.id,
    title: task.title,
    state: stateOf(task),
    last_activity: task.updated_at,
    size: sumSizes(folders.map((folder) => folder.size)),
    rebuildable_bytes: targets !== null && targets.length === 0 ? 0 : (rebuildable?.bytes ?? null),
    folders,
  }
}

/** Orphans from the last look into the roots; none until the first look ends. */
async function listedOrphans(found: Looks | null) {
  return found === null ? [] : (await findOrphans(cachedWork, orphanLooks(found))).map(publicOrphan)
}

/**
 * Every agent's folders with sizes, the orphans and the disk, from what is measured so far. It
 * only reads; each look it needs runs in the background once per its interval.
 */
export async function storageOverview(): Promise<StorageOverview> {
  const worktrees = await taskLocation.worktreeDirsByTask()
  const found = looks.get(await rootsSignature(), lookIntoRoots)
  const clones = found?.clones ?? new Map<string, string[]>()
  const agents = await Promise.all(
    (await tasks.listAll()).map(async (task) =>
      agentStorage(task, { worktrees: worktrees.get(task.id) ?? [], clones: clones.get(task.id) ?? [] }),
    ),
  )
  agents.sort((a, b) => {
    const order = bySize(a.size, b.size)
    return order !== 0 ? order : a.title.localeCompare(b.title)
  })
  const orphans = await listedOrphans(found)
  const counted = new Map<string, FolderSize | null>()
  for (const item of [...agents.flatMap((agent) => agent.folders), ...orphans]) {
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
    total_capped: total === null || total.capped,
    rebuildable_bytes: agents.reduce((sum, agent) => sum + (agent.rebuildable_bytes ?? 0), 0),
    agents,
    orphans,
    measuring: measuring(),
    schedule: await storageSettings.get(),
    docker: await dockerUsage(health.disks),
  }
}
