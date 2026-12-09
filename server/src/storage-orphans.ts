import fs from 'node:fs'
import type { Orphan, RemovalResult, Task } from '@seti/shared'
import { audit } from './audit.js'
import { tasks } from './db.js'
import { refuseDelegates } from './ea-guard.js'
import { errorText } from './error-text.js'
import { owned, owners, type Owners } from './folder-owners.js'
import { folderUnsavedWork } from './git-state.js'
import { forgetWorktree } from './git.js'
import { githubMergedPr } from './merged-prs.js'
import { busyReason, OWNED_ROOTS, removalRefusal, removeOwnedDir, type OwnedRoot } from './owned-dirs.js'
import { bySize, cachedSize, forgetSizes, lastSize } from './size-cache.js'
import type { ScanEntry } from './storage-worker-protocol.js'
import { storageWorker } from './storage-worker.js'
import { folderClaims } from './store/folder-claims.js'
import { taskLocation, type WorktreeRecord } from './store/task-location.js'
import { ownedClones } from './work-clones.js'

/** The roots Seti makes agents' folders in, which orphans are looked for in. */
const ORPHAN_ROOTS = ['scratch', 'worktrees', 'workspace', 'sandbox', 'archive'] as const satisfies readonly OwnedRoot[]

/** A folder that changed lately may belong to an agent still starting, so it stays this long. */
const GRACE_MS = 60 * 60 * 1000

const AUDIT_PATHS_MAX = 50

const bytesText = (bytes: number) => `${String(bytes)} bytes`

export interface FoundOrphan extends Orphan {
  root: OwnedRoot | null
  record: WorktreeRecord | null
}

/** Why a folder holds work removing it would lose, or is in use now; null when neither. */
export type WorkCheck = (dir: string) => Promise<string | null>

/** A work check whose answer is not in yet: undefined until the folder was checked. */
export type CachedWorkCheck = (dir: string) => Promise<string | null | undefined>

const CHECKING = 'it is being checked for unsaved work'

/** How long a look into Seti's roots or into one folder may run in the storage worker. */
const LOOK_TIMEOUT_MS = 5 * 60_000

/** A process working in the folder, or work git has not saved in a repository in it. */
export const workNow: WorkCheck = async (dir) => {
  const busy = await busyReason(dir)
  if (busy !== null) {
    return busy
  }
  const repos = await storageWorker.run(`repos ${dir}`, { kind: 'repos', dir }, { timeoutMs: LOOK_TIMEOUT_MS })
  return folderUnsavedWork(dir, githubMergedPr, repos)
}

/** When each root last gained or lost a folder; a new value means a new look is due. */
export async function rootsSignature(): Promise<string> {
  const stamps = await Promise.all(
    ORPHAN_ROOTS.map(async (root) => (await fs.promises.stat(OWNED_ROOTS[root]).catch(() => null))?.mtimeMs ?? 0),
  )
  return stamps.join(',')
}

/** Every folder directly in Seti's roots that orphans are looked for in, read in the worker. */
export async function scanRoots(): Promise<ScanEntry[]> {
  const roots = ORPHAN_ROOTS.map((root) => OWNED_ROOTS[root]).filter((dir) => fs.existsSync(dir))
  return storageWorker.run('orphan scan', { kind: 'scan', roots }, { timeoutMs: LOOK_TIMEOUT_MS })
}

/** Why removing orphans leaves a folder: its path, a recent change, a process or unsaved work. */
async function keptBecause(dir: string, root: OwnedRoot, changedAgo: number, work: CachedWorkCheck) {
  const refusal = removalRefusal(dir, root, [])
  if (refusal !== null) {
    return { kept: refusal, checking: false }
  }
  if (changedAgo < GRACE_MS) {
    return { kept: 'it changed in the last hour, so an agent may be starting in it', checking: false }
  }
  const reason = await work(dir)
  return reason === undefined ? { kept: CHECKING, checking: true } : { kept: reason, checking: false }
}

async function orphanFolders(scanned: readonly ScanEntry[], who: Owners, at: number, work: CachedWorkCheck) {
  const found: FoundOrphan[] = []
  for (const { root: rootDir, dir, changed_ms: changed } of scanned) {
    const root = ORPHAN_ROOTS.find((name) => OWNED_ROOTS[name] === rootDir)
    if (root === undefined || owned(dir, who)) {
      continue
    }
    found.push({
      path: dir,
      kind: 'folder',
      where: rootDir,
      size: cachedSize(dir),
      modified_at: new Date(changed).toISOString(),
      ...(await keptBecause(dir, root, at - changed, work)),
      root,
      record: null,
    })
  }
  return found
}

/** Worktree records of agents that are not archived whose folders are gone. */
async function staleRecords(): Promise<FoundOrphan[]> {
  return (await taskLocation.liveWorktreeRecords())
    .filter((record) => !fs.existsSync(record.dir))
    .map((record) => ({
      path: record.dir,
      kind: 'worktree_record',
      where: `agent "${record.title}"`,
      size: null,
      modified_at: null,
      kept: null,
      checking: false,
      root: null,
      record,
    }))
}

/** What a listing read in the background: the roots' folders and the claimed clones. */
export interface OrphanLooks {
  scanned: readonly ScanEntry[]
  clones: readonly string[]
}

/**
 * Folders no agent owns in Seti's roots, and worktree records whose folder is gone. `work` says
 * why a folder must stay; a listing passes a cached check and cached looks, a removal neither and
 * names the paths it asks about in `only`, so it checks no other folder.
 */
export async function findOrphans(
  work: CachedWorkCheck = workNow,
  looks?: OrphanLooks,
  only?: ReadonlySet<string>,
): Promise<FoundOrphan[]> {
  const at = Date.now()
  const clones = looks?.clones ?? [...(await ownedClones()).keys()]
  const scanned = (looks?.scanned ?? (await scanRoots())).filter((entry) => only?.has(entry.dir) ?? true)
  const records = (await staleRecords()).filter((record) => only?.has(record.path) ?? true)
  const found = [...(await orphanFolders(scanned, await owners(clones), at, work)), ...records]
  return found.sort((a, b) => {
    const order = bySize(a.size, b.size)
    return order !== 0 ? order : a.path.localeCompare(b.path)
  })
}

export const publicOrphan = ({ root: _root, record: _record, ...orphan }: FoundOrphan): Orphan => orphan

async function removeOne(
  orphan: FoundOrphan,
  all: readonly Task[],
): Promise<{ refusal: string | null; bytes: number | null }> {
  if (orphan.record !== null) {
    await forgetWorktree(orphan.record.repo_path, orphan.record.dir)
    await taskLocation.forgetWorktree(orphan.record.task_id, orphan.record.dir)
    return { refusal: null, bytes: null }
  }
  if (orphan.root === null) {
    return { refusal: 'it lies in no root of Seti', bytes: null }
  }
  const bytes = lastSize(orphan.path)?.bytes ?? null
  const refusal = await removeOwnedDir(orphan.path, orphan.root, all)
  forgetSizes(orphan.path)
  if (refusal === null) {
    await folderClaims.forget(orphan.path)
  }
  return { refusal, bytes }
}

async function auditRemoval(result: RemovalResult): Promise<void> {
  const lines = result.removed
    .slice(0, AUDIT_PATHS_MAX)
    .map((removed) => `${removed.path}: ${removed.bytes === null ? 'a record' : bytesText(removed.bytes)}`)
  return audit.record({
    actor: 'user',
    kind: 'system.orphans_removed',
    subject_type: 'system',
    summary: `Removed ${String(result.removed.length)} orphan(s), ${String(result.freed_bytes)} bytes`,
    detail: {
      orphans: lines,
      removed: result.removed.length,
      freed_bytes: result.freed_bytes,
      refused: result.refused.length,
    },
  })
}

/**
 * Removes the named orphans that are still orphans now and that nothing keeps, each checked again
 * just before; anything else is refused with its reason. Folders go through owned-dirs. What each
 * frees is its last measured size, so a removal never waits for a folder to be measured.
 */
export async function removeOrphans(paths: readonly string[]): Promise<RemovalResult> {
  refuseDelegates('remove orphan folders')
  const wanted = new Set(paths)
  const now = new Map((await findOrphans(workNow, undefined, wanted)).map((orphan) => [orphan.path, orphan]))
  const all = await tasks.listAll()
  const result: RemovalResult = { removed: [], refused: [], freed_bytes: 0 }
  for (const target of wanted) {
    const orphan = now.get(target)
    if (orphan === undefined) {
      result.refused.push({ path: target, reason: 'it is not an orphan now' })
      continue
    }
    if (orphan.kept !== null) {
      result.refused.push({ path: target, reason: orphan.kept })
      continue
    }
    const { refusal, bytes } = await removeOne(orphan, all).catch((e: unknown) => ({
      refusal: errorText(e),
      bytes: null,
    }))
    if (refusal === null) {
      result.removed.push({ path: target, bytes })
      result.freed_bytes += bytes ?? 0
    } else {
      result.refused.push({ path: target, reason: refusal })
    }
  }
  if (result.removed.length > 0) {
    await auditRemoval(result)
  }
  return result
}
