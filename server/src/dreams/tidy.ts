import fs from 'node:fs/promises'
import type { DreamCleanup, DreamRun, Task } from '@seti/shared'
import { audit } from '../audit.js'
import { tasks } from '../db.js'
import { folderUnsavedWork, reposIn } from '../git-state.js'
import { busyReason, removeOwnedDir } from '../owned-dirs.js'
import { forgetSizes, freshSize } from '../size-cache.js'
import { cleanAgent, cleanRefusal, planClean } from '../storage-clean.js'
import { dreamCleanups } from '../store/dream-proposals.js'
import { clonesOf } from '../work-clones.js'
import { CLONE_IDLE_DAYS, DAY_MS, dreamJob, lastUses, REBUILDABLE_IDLE_DAYS, type Unused } from './idle.js'
import { checkProposal } from './proposal-checks.js'
import { applyIntoTrash } from './trash.js'

type Run = Pick<DreamRun, 'id' | 'task_id'>

/** What a dream's workspace tidy did: bytes freed by kind, and Seti's lines for the report. */
export interface TidyOutcome {
  freed: { rebuildable: number; clone: number; trash: number }
  found: string[]
}

const REBUILDABLE_REASON = `Rebuildable, unused ${String(REBUILDABLE_IDLE_DAYS)}+ days`
const CLONE_REASON = `Its work is all on a remote, unused ${String(CLONE_IDLE_DAYS)}+ days`

/** Removes the agent's rebuildable folders nobody used for `REBUILDABLE_IDLE_DAYS`. */
async function rebuildable(task: Task, run: Run, at: number): Promise<number> {
  const cutoff = at - REBUILDABLE_IDLE_DAYS * DAY_MS
  const targets = (await planClean(task)).plan.targets
  const used = await lastUses(
    targets.map((target) => target.dir),
    'rebuildable',
    dreamJob(task.id, 'rebuildable use'),
  )
  const idle = targets.filter((_target, i) => (used[i] ?? at) < cutoff)
  if (idle.length === 0) {
    return 0
  }
  const dirs = idle.map((target) => target.dir)
  const result = await cleanAgent(task, { actor: 'system', dirs, reason: `a dream's tidy, ${REBUILDABLE_REASON}` })
  for (const removed of result.removed) {
    const bytes = removed.bytes ?? 0
    await dreamCleanups.add(run, {
      kind: 'rebuildable',
      target: removed.path,
      reason: REBUILDABLE_REASON,
      bytes,
      state: 'removed',
    })
  }
  for (const refused of result.refused) {
    const row = { kind: 'rebuildable', target: refused.path, reason: REBUILDABLE_REASON, bytes: 0 } as const
    await dreamCleanups.add(run, { ...row, state: 'refused', detail: refused.reason })
  }
  return result.freed_bytes
}

async function removeClone(task: Task, run: Run, dir: string, users: readonly Task[]): Promise<number> {
  const unsaved = await folderUnsavedWork(dir, undefined, await reposIn(dir, dreamJob(task.id, `repos ${dir}`)))
  const bytes = unsaved === null ? (await freshSize(dir)).bytes : 0
  const refusal = unsaved ?? (await removeOwnedDir(dir, 'scratch', users))
  const row = { kind: 'clone', target: dir, reason: CLONE_REASON, bytes } as const
  if (refusal !== null) {
    await dreamCleanups.add(run, { ...row, state: 'refused', detail: refusal })
    return 0
  }
  forgetSizes(dir)
  await dreamCleanups.add(run, { ...row, state: 'removed' })
  await audit.record({
    actor: 'system',
    kind: 'dream.cleaned',
    subject_type: 'task',
    subject_id: task.id,
    summary: `A dream of ${task.title} removed the clone ${dir}, ${String(bytes)} bytes`,
    detail: { run: run.id, kind: 'clone', target: dir, bytes, reason: CLONE_REASON },
  })
  return bytes
}

/** Removes the agent's own clones (RES-24) with no unsaved work (RES-25) unused `CLONE_IDLE_DAYS`. */
async function clones(task: Task, run: Run, at: number): Promise<number> {
  const cutoff = at - CLONE_IDLE_DAYS * DAY_MS
  const users = await tasks.listAll()
  let freed = 0
  const all = await clonesOf(task.id)
  const used = await lastUses(all, 'clone', dreamJob(task.id, 'clone use'))
  for (const dir of all.filter((_clone, i) => (used[i] ?? at) < cutoff)) {
    freed += await removeClone(task, run, dir, users)
  }
  return freed
}

async function trashOne(task: Task, cleanup: DreamCleanup, listed: ReadonlyMap<string, Unused>): Promise<number> {
  const others = (await tasks.listAll()).filter((other) => other.archived_at === null)
  const checked = await checkProposal(cleanup.target, task, others, listed)
  const isDir = typeof checked !== 'string' && (await fs.stat(checked.path)).isDirectory()
  const busy = isDir ? await busyReason(checked.path) : null
  const refusal = typeof checked === 'string' ? checked : busy
  if (refusal !== null || typeof checked === 'string') {
    await dreamCleanups.settle(cleanup.id, 'refused', refusal)
    return 0
  }
  try {
    await applyIntoTrash(cleanup, checked)
  } catch (e) {
    await dreamCleanups.settle(cleanup.id, 'refused', e instanceof Error ? e.message : String(e))
    return 0
  }
  await dreamCleanups.settle(cleanup.id, 'trashed', null, checked.bytes)
  return checked.bytes
}

/** Moves what the dream proposed into the trash, each checked again now. */
async function trash(task: Task, run: Run, listed: ReadonlyMap<string, Unused>): Promise<number> {
  let freed = 0
  for (const cleanup of (await dreamCleanups.ofRun(run.id)).filter((row) => row.state === 'pending')) {
    freed += await trashOne(task, cleanup, listed)
  }
  return freed
}

/** Refuses what the dream proposed, with the one reason the whole tidy did not run. */
async function refuseAll(run: Run, reason: string): Promise<void> {
  for (const cleanup of (await dreamCleanups.ofRun(run.id)).filter((row) => row.state === 'pending')) {
    await dreamCleanups.settle(cleanup.id, 'refused', reason)
  }
}

const NOTHING: TidyOutcome['freed'] = { rebuildable: 0, clone: 0, trash: 0 }

/**
 * A dream's workspace tidy, which Seti applies on its own after the dream: rebuildable folders
 * and merged clones long unused are removed, and what the dream proposed from Seti's list of
 * long-unused files is moved into the trash. Each is checked just before; a refusal is recorded
 * and the tidy moves on. Nothing runs while the agent runs a turn or background work.
 */
export async function tidyWorkspace(
  task: Task,
  run: Run,
  listed: ReadonlyMap<string, Unused>,
  at = Date.now(),
): Promise<TidyOutcome> {
  const busy = cleanRefusal(task)
  if (busy !== null) {
    await refuseAll(run, busy)
    return { freed: NOTHING, found: ['Seti: left the workspace as it was, since the agent was at work'] }
  }
  const found: string[] = []
  const freed = { ...NOTHING }
  const steps: [keyof TidyOutcome['freed'], () => Promise<number>][] = [
    ['rebuildable', async () => rebuildable(task, run, at)],
    ['clone', async () => clones(task, run, at)],
    ['trash', async () => trash(task, run, listed)],
  ]
  for (const [kind, step] of steps) {
    try {
      freed[kind] = await step()
    } catch (e) {
      found.push(`Seti: the ${kind} tidy stopped: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  return { freed, found }
}
