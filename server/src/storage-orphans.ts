import fs from 'node:fs'
import path from 'node:path'
import type { Orphan } from '@seti/shared'
import { owned, owners, type Owners } from './folder-owners.js'
import { lastChange } from './folder-scans.js'
import { OWNED_ROOTS, removalRefusal, type OwnedRoot } from './owned-dirs.js'
import { bySize, cachedSize } from './size-cache.js'
import type { ScanEntry } from './storage-worker-protocol.js'
import { storageWorker } from './storage-worker.js'
import { taskLocation, type WorktreeRecord } from './store/task-location.js'
import { ownedClones } from './work-clones.js'

/** The roots Seti makes agents' folders in, which orphans are looked for in. */
const ORPHAN_ROOTS = [
  'scratch',
  'worktrees',
  'workspace',
  'sandbox',
  'archive',
  'agents',
] as const satisfies readonly OwnedRoot[]

/** A folder that changed lately may belong to an agent still starting, so it stays this long. */
const GRACE_MS = 60 * 60 * 1000
const GRACE_WORDS = 'it changed in the last hour, so an agent may be starting in it'

export interface FoundOrphan extends Orphan {
  root: OwnedRoot | null
}

/** A work check whose answer is not in yet: undefined until the folder was checked. */
export type CachedWorkCheck = (dir: string) => Promise<string | null | undefined>

const CHECKING = 'it is being checked for unsaved work'

/** How long a look into Seti's roots may run in the storage worker. */
const LOOK_TIMEOUT_MS = 5 * 60_000

/** The root of Seti's that orphans are looked for in and holds `dir` right in it, if any. */
export function orphanRootOf(dir: string): OwnedRoot | null {
  const parent = path.dirname(dir)
  const root = ORPHAN_ROOTS.find((name) => OWNED_ROOTS[name] === parent)
  return root === undefined || path.basename(dir).startsWith('.') ? null : root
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
    return { kept: GRACE_WORDS, checking: false }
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
    })
  }
  return found
}

/** Worktree records of agents that are not archived whose folders are gone. */
export const lostRecords = async (): Promise<WorktreeRecord[]> =>
  (await taskLocation.liveWorktreeRecords()).filter((record) => !fs.existsSync(record.dir))

async function staleRecords(): Promise<FoundOrphan[]> {
  return (await lostRecords()).map((record) => ({
    path: record.dir,
    kind: 'worktree_record',
    where: `agent "${record.title}"`,
    size: null,
    modified_at: null,
    kept: null,
    checking: false,
    root: null,
  }))
}

/** What a listing read in the background: the roots' folders and the claimed clones. */
export interface OrphanLooks {
  scanned: readonly ScanEntry[]
  clones: readonly string[]
}

/**
 * Folders no agent owns in Seti's roots, and worktree records whose folder is gone. `work` says
 * why a folder must stay; a listing passes a cached check and cached looks.
 */
export async function findOrphans(work: CachedWorkCheck, looks?: OrphanLooks): Promise<FoundOrphan[]> {
  const at = Date.now()
  const clones = looks?.clones ?? [...(await ownedClones()).keys()]
  const scanned = looks?.scanned ?? (await scanRoots())
  const found = [...(await orphanFolders(scanned, await owners(clones), at, work)), ...(await staleRecords())]
  return found.sort((a, b) => {
    const order = bySize(a.size, b.size)
    return order !== 0 ? order : a.path.localeCompare(b.path)
  })
}

/** Why removing orphans must leave `dir` now, by its path and its last change; null when neither. */
export function keptNow(dir: string, root: OwnedRoot, others: Parameters<typeof removalRefusal>[2]): string | null {
  return removalRefusal(dir, root, others) ?? (Date.now() - lastChange(dir) < GRACE_MS ? GRACE_WORDS : null)
}

export const publicOrphan = ({ root: _root, ...orphan }: FoundOrphan): Orphan => orphan
