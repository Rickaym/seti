import fs from 'node:fs/promises'
import path from 'node:path'
import type { DreamCleanup, TrashItem } from '@seti/shared'
import { audit } from '../audit.js'
import { TRASH_ROOT } from '../config.js'
import { diskHealth } from '../disk-watch.js'
import { refuseAgent, refuseDelegates } from '../ea-guard.js'
import { errorText } from '../error-text.js'
import { HttpError } from '../http.js'
import { removeOwnedDir } from '../owned-dirs.js'
import { trashItems } from '../store/dream-proposals.js'
import { DAY_MS } from './idle.js'
import type { Checked } from './proposal-checks.js'

/** `trash_keep`: how long a dream's trash item stays restorable. */
const TRASH_KEEP_MS = 14 * DAY_MS
/** `trash_keep_tight`: the keep while a disk Seti uses is at warning or worse. */
const TRASH_KEEP_TIGHT_MS = 3 * DAY_MS
const SWEEP_MS = 60 * 60_000

/** A fresh folder in the trash for one item, one level below its root. */
async function newSlot(cleanupId: number): Promise<string> {
  await fs.mkdir(TRASH_ROOT, { recursive: true, mode: 0o700 })
  return fs.mkdtemp(path.join(TRASH_ROOT, `p${String(cleanupId)}-`))
}

/** Moves a path into a trash slot; across disks it refuses rather than copy and delete. */
async function moveIn(from: string, slot: string): Promise<string> {
  const to = path.join(slot, path.basename(from))
  try {
    await fs.rename(from, to)
  } catch (e) {
    await removeOwnedDir(slot, 'trash', [])
    const crossDisk = (e as NodeJS.ErrnoException).code === 'EXDEV'
    throw new Error(crossDisk ? `${from} is on another disk than the trash` : `Could not move ${from}`)
  }
  return to
}

/** Moves what a dream's tidy checked into the trash, restorable until its keep ends. */
export async function applyIntoTrash(cleanup: DreamCleanup, checked: Checked): Promise<TrashItem> {
  const trashPath = await moveIn(checked.path, await newSlot(cleanup.id))
  const item = await trashItems.add({
    task_id: cleanup.task_id,
    proposal_id: cleanup.id,
    original_path: cleanup.target,
    trash_path: trashPath,
    bytes: checked.bytes,
    purge_after: new Date(Date.now() + TRASH_KEEP_MS).toISOString(),
  })
  await audit.record({
    actor: 'system',
    kind: 'dream.trashed',
    subject_type: 'task',
    subject_id: cleanup.task_id,
    summary: `A dream moved ${cleanup.target} into the trash`,
    detail: { run: cleanup.run_id, trash: item.id, target: cleanup.target, bytes: item.bytes, reason: cleanup.reason },
  })
  return item
}

/**
 * Puts a trash item back where it was; refused with 409 when the place is taken. The user's, or
 * the EA's after the user's yes; never an agent's.
 */
export async function restoreFromTrash(id: number): Promise<TrashItem> {
  refuseAgent('restore from the trash')
  const found = await trashItems.get(id)
  if (found?.item.restored_at !== null) {
    throw new HttpError(404, 'No such item in the trash')
  }
  const { item, trashPath } = found
  if ((await fs.lstat(item.original_path).catch(() => null)) !== null) {
    throw new HttpError(409, `${item.original_path} is taken; move it away first`)
  }
  await fs.rename(trashPath, item.original_path)
  await removeOwnedDir(path.dirname(trashPath), 'trash', [])
  await trashItems.restored(item.id)
  await audit.record({
    actor: 'user',
    kind: 'dream.restored',
    subject_type: 'task',
    subject_id: item.task_id,
    summary: `Restored ${item.original_path} from the trash`,
    detail: { trash: item.id, target: item.original_path, bytes: item.bytes },
  })
  return { ...item, restored_at: new Date().toISOString() }
}

/** Items put in the trash before this instant are due now: 3 days back on a tight disk, else none. */
function tightCutoff(at = Date.now()): string | null {
  return diskHealth().level === 'ok' ? null : new Date(at - TRASH_KEEP_TIGHT_MS).toISOString()
}

/** Removes trash items for good: those past their keep, or every one when `all`. */
async function purgeTrash(all: boolean): Promise<{ count: number; bytes: number }> {
  let count = 0
  let bytes = 0
  const due = all ? await trashItems.due(null) : await trashItems.due(new Date().toISOString(), tightCutoff())
  for (const row of due) {
    const refusal = await removeOwnedDir(path.dirname(row.trash_path), 'trash', [])
    if (refusal === null) {
      await trashItems.purged(row.id)
      count += 1
      bytes += Number(row.bytes)
    }
  }
  if (count > 0) {
    const tight = !all && tightCutoff() !== null
    await audit.record({
      actor: all ? 'user' : 'system',
      kind: 'dream.trash_purged',
      subject_type: 'system',
      summary: `Removed ${String(count)} items from the trash for good${tight ? ', early on a tight disk' : ''}`,
      detail: { count, bytes, tight },
    })
  }
  return { count, bytes }
}

/** Empties the trash now; only the user does that. */
export async function emptyTrash(): Promise<{ count: number; bytes: number }> {
  refuseDelegates('empty the trash')
  return purgeTrash(true)
}

/** Purges what is past its keep now, sooner while a disk is at warning or worse. */
export const sweepTrash = async () => purgeTrash(false)

/** Every hour: sweeps the trash. */
export function startTrashSweep(): void {
  const sweep = () => {
    void sweepTrash().catch((e: unknown) => {
      process.stderr.write(`dreams: the trash sweep failed: ${errorText(e)}\n`)
    })
  }
  setInterval(sweep, SWEEP_MS).unref()
}
