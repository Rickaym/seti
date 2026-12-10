import fs from 'node:fs'
import path from 'node:path'
import type { Task } from '@seti/shared'
import { workFolderOf } from './agent-paths.js'
import { audit } from './audit.js'
import { busyReason, gitDirOf } from './busy-dirs.js'
import { tasks } from './db.js'
import { errorText } from './error-text.js'
import { folderUnsavedWork } from './git-state.js'
import { removalRefusal, removeNestedRepo, removeOwnedDir } from './owned-dirs.js'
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

/** How one clone is checked and removed: right in the work root, or in an agent's root. */
interface CloneRemoval {
  refusal: (dir: string) => string | null
  remove: (dir: string) => Promise<string | null>
}

const inWorkRoot = (others: readonly Task[]): CloneRemoval => ({
  refusal: (dir) => removalRefusal(dir, 'scratch', others),
  remove: async (dir) => removeOwnedDir(dir, 'scratch', others),
})

/** A rooted agent's clones sit in its working folder, which the agent itself still names. */
const inRoot = (task: Task & { root: string }, others: readonly Task[]): CloneRemoval => {
  const inside = { base: task.root, root: 'agents' as const }
  return {
    refusal: () => null,
    remove: async (dir) => removeNestedRepo(dir, inside, others, [...others, task]),
  }
}

/** The repositories right in a rooted agent's working folder. */
async function rootClones(task: Task): Promise<string[]> {
  const work = workFolderOf(task)
  if (work === null || !fs.existsSync(work)) {
    return []
  }
  return (await fs.promises.readdir(work, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(work, entry.name))
    .filter((dir) => gitDirOf(dir) !== null)
}

/** Removes a clone when no other agent uses it, nothing works in it and it holds no unsaved work. */
async function freeClone(dir: string, how: CloneRemoval): Promise<CloneOutcome> {
  const kept = (reason: string): CloneOutcome => ({ dir, bytes: null, kept_because: reason })
  const refusal = how.refusal(dir) ?? (await busyReason(dir)) ?? (await folderUnsavedWork(dir))
  if (refusal !== null) {
    return kept(refusal)
  }
  const { bytes } = await freshSize(dir)
  const removal = await how.remove(dir).catch((e: unknown) => errorText(e))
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
    const rooted = task.root === null ? null : { ...task, root: task.root }
    const how = rooted === null ? inWorkRoot(others) : inRoot(rooted, others)
    const outcomes: CloneOutcome[] = []
    for (const dir of rooted === null ? await clonesOf(taskId) : await rootClones(rooted)) {
      outcomes.push(await freeClone(dir, how))
    }
    if (outcomes.some((outcome) => outcome.kept_because === null)) {
      await auditFreed(task, outcomes)
    }
    return outcomes
  })
}
