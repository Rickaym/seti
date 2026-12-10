import type { Task } from '@seti/shared'
import { audit } from './audit.js'
import { busyReason } from './busy-dirs.js'
import { tasks } from './db.js'
import { errorText } from './error-text.js'
import { folderUnsavedWork } from './git-state.js'
import { removalRefusal, removeOwnedDir } from './owned-dirs.js'
import { forgetSizes, freshSize } from './size-cache.js'
import { folderClaims } from './store/folder-claims.js'
import { inLane } from './task-lane.js'
import { clonesOf } from './work-clones.js'

/** What archiving did with one clone the agent made in the work root. */
export interface CloneOutcome {
  dir: string
  bytes: number | null
  kept_because: string | null
}

/** Removes a clone when no other agent uses it, nothing works in it and it holds no unsaved work. */
async function freeClone(dir: string, others: readonly Task[]): Promise<CloneOutcome> {
  const kept = (reason: string): CloneOutcome => ({ dir, bytes: null, kept_because: reason })
  const refusal = removalRefusal(dir, 'scratch', others) ?? (await busyReason(dir)) ?? (await folderUnsavedWork(dir))
  if (refusal !== null) {
    return kept(refusal)
  }
  const { bytes } = await freshSize(dir)
  const removal = await removeOwnedDir(dir, 'scratch', others).catch((e: unknown) => errorText(e))
  if (removal !== null) {
    return kept(removal)
  }
  forgetSizes(dir)
  await folderClaims.forget(dir)
  return { dir, bytes, kept_because: null }
}

async function auditFreed(task: Task, outcomes: readonly CloneOutcome[]): Promise<void> {
  const removed = outcomes.filter((outcome) => outcome.kept_because === null)
  const freed = removed.reduce((sum, outcome) => sum + (outcome.bytes ?? 0), 0)
  await audit.record({
    actor: 'system',
    kind: 'task.files_archived',
    subject_type: 'task',
    subject_id: task.id,
    summary: `Removed ${String(removed.length)} clone(s) of archived agent "${task.title}", ${String(freed)} bytes`,
    detail: {
      title: task.title,
      removed: removed.map((outcome) => `${outcome.dir}: ${String(outcome.bytes ?? 0)} bytes`),
      kept: outcomes.flatMap((outcome) =>
        outcome.kept_because === null ? [] : [`${outcome.dir}: ${outcome.kept_because}`],
      ),
      freed_bytes: freed,
    },
  })
}

/**
 * Removes the clones an archived agent made in the work root, the way archiving frees its
 * worktrees: only those no other agent uses, nothing works in, and whose work is on a remote.
 */
export async function freeArchivedClones(taskId: string): Promise<CloneOutcome[]> {
  return inLane(taskId, async () => {
    const task = await tasks.get(taskId)
    if (task === undefined || task.archived_at === null) {
      return []
    }
    const others = (await tasks.listAll()).filter((other) => other.id !== taskId)
    const outcomes: CloneOutcome[] = []
    for (const dir of await clonesOf(taskId)) {
      outcomes.push(await freeClone(dir, others))
    }
    if (outcomes.some((outcome) => outcome.kept_because === null)) {
      await auditFreed(task, outcomes)
    }
    return outcomes
  })
}
