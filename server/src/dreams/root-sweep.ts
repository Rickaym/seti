import fs from 'node:fs'
import path from 'node:path'
import { HOME_CACHES, type Task } from '@seti/shared'
import { audit } from '../audit.js'
import { tasks } from '../db.js'
import { errorText } from '../error-text.js'
import { folderUnsavedWork, reposIn } from '../git-state.js'
import type { MergedPrCheck } from '../merged-prs.js'
import { removeNestedDir, type NestedIn } from '../owned-dirs.js'
import { midMoveReason } from '../root-move-guard.js'
import { forgetSizes, freshSize } from '../size-cache.js'
import { cleanRefusal } from '../storage-clean.js'
import { cloneSweep } from '../store/clone-sweep.js'
import { rootMoves } from '../store/root-moves.js'
import { sweepJob, sweptAgents } from './clone-places.js'
import { heldMerged, heldPrs } from './clone-prs.js'
import { DAY_MS, lastUses, REBUILDABLE_IDLE_DAYS } from './idle.js'

/** `tmp_idle`: an entry of an agent's /tmp nobody touched this long goes while the agent is idle. */
const TMP_IDLE_MS = 2 * DAY_MS
/** `cache_idle`: an agent's caches go once it did no work this long, as rebuildable output does. */
const CACHE_IDLE_MS = REBUILDABLE_IDLE_DAYS * DAY_MS
/** Nothing that changed this recently is removed, whatever else holds. */
const QUIET_MS = DAY_MS
/** How many removed paths one audit event names; the count and bytes cover the rest. */
const AUDIT_PATHS_MAX = 50

type Kind = 'tmp' | 'cache'

const WORDS: Record<Kind, { action: 'emptied' | 'pruned'; audit: string; reason: string }> = {
  tmp: {
    action: 'emptied',
    audit: 'tmp_emptied',
    reason: `nobody touched it for ${String(TMP_IDLE_MS / DAY_MS)} days while the agent was idle`,
  },
  cache: {
    action: 'pruned',
    audit: 'cache_pruned',
    reason: `the agent did no work for ${String(REBUILDABLE_IDLE_DAYS)} days; a reinstall makes it again`,
  },
}

interface RootSweep {
  task: Task
  inside: NestedIn
  others: Task[]
  night: string
  deadline: number
  now: () => number
  merged: MergedPrCheck
}

/** What one kind of removal took from one agent's root: each path with its bytes. */
type Removed = { path: string; bytes: number }[]

/** A real file with its size or a folder, never a symlink, so the sweep never reaches through one. */
async function kindOf(target: string): Promise<{ kind: 'file' | 'dir'; size: number } | null> {
  const stat = await fs.promises.lstat(target).catch(() => null)
  if (stat?.isDirectory() === true) {
    return { kind: 'dir', size: 0 }
  }
  return stat?.isFile() === true ? { kind: 'file', size: stat.size } : null
}

/** The real files and folders directly in a folder. */
async function entriesOf(dir: string): Promise<string[]> {
  if ((await kindOf(dir))?.kind !== 'dir') {
    return []
  }
  const all = (await fs.promises.readdir(dir)).map((name) => path.join(dir, name))
  const kinds = await Promise.all(all.map(kindOf))
  return all.filter((_, i) => kinds[i] !== null)
}

/** Whether a /tmp folder holds work git has not saved in a repository in it. */
async function holdsUnsaved(sweep: RootSweep, target: string): Promise<boolean> {
  if ((await kindOf(target))?.kind !== 'dir') {
    return false
  }
  const repos = await reposIn(target, sweepJob(`repos ${target}`))
  return repos?.length !== 0 && (await folderUnsavedWork(target, sweep.merged, repos)) !== null
}

/** Removes one entry through owned-dirs, which checks it and that nothing works in it; its bytes. */
async function removeOne(sweep: RootSweep, target: string): Promise<number | null> {
  const found = await kindOf(target)
  if (found === null) {
    return null
  }
  const bytes = found.kind === 'dir' ? (await freshSize(target)).bytes : found.size
  const refusal = await removeNestedDir(target, sweep.inside, sweep.others).catch((e: unknown) => errorText(e))
  if (refusal !== null) {
    return null
  }
  forgetSizes(target)
  return bytes
}

/** Removes each target `keep` lets go, one at a time, until the deadline. */
async function removeAll(
  sweep: RootSweep,
  targets: readonly string[],
  keep: (target: string) => Promise<boolean>,
): Promise<Removed> {
  const removed: Removed = []
  for (const target of targets) {
    if (sweep.now() >= sweep.deadline || cleanRefusal(sweep.task) !== null) {
      break
    }
    const bytes = (await keep(target)) ? null : await removeOne(sweep, target)
    if (bytes !== null) {
      removed.push({ path: target, bytes })
    }
  }
  return removed
}

/** Empties the /tmp entries nobody touched for `tmp_idle`, unless one holds unsaved work. */
async function sweepTmp(sweep: RootSweep, tmp: string): Promise<Removed> {
  const entries = await entriesOf(tmp)
  const used = await lastUses(entries, 'clone', sweepJob(`tmp ${tmp}`))
  const idle = entries.filter((_, i) => sweep.now() - (used[i] ?? sweep.now()) >= TMP_IDLE_MS)
  return removeAll(sweep, idle, async (entry) => holdsUnsaved(sweep, entry))
}

/** Prunes the caches in the agent's home once it did no work for `cache_idle`. */
async function sweepCaches(sweep: RootSweep, home: string): Promise<Removed> {
  if (sweep.now() - Date.parse(sweep.task.updated_at) < CACHE_IDLE_MS) {
    return []
  }
  const paths = HOME_CACHES.map((cache) => path.join(home, cache))
  const kinds = await Promise.all(paths.map(kindOf))
  const caches = paths.filter((_, i) => kinds[i]?.kind === 'dir')
  const changed = await lastUses(caches, 'changed', sweepJob(`caches ${home}`))
  const quiet = caches.filter((_, i) => sweep.now() - (changed[i] ?? sweep.now()) >= QUIET_MS)
  return removeAll(sweep, quiet, async () => Promise.resolve(false))
}

/** Records one kind of removal for the dream log, and audits its paths and bytes, never contents. */
async function report(sweep: RootSweep, kind: Kind, removed: Removed, where: string): Promise<void> {
  if (removed.length === 0) {
    return
  }
  const words = WORDS[kind]
  const bytes = removed.reduce((sum, item) => sum + item.bytes, 0)
  for (const item of removed) {
    const row = { night: sweep.night, task_id: sweep.task.id, path: item.path, action: words.action, why: kind }
    await cloneSweep.record({ ...row, bytes: item.bytes, folders: 1, reason: words.reason })
  }
  await audit.record({
    actor: 'system',
    kind: 'dream.cleaned',
    subject_type: 'task',
    subject_id: sweep.task.id,
    summary: `The nightly sweep removed ${String(removed.length)} item(s), ${String(bytes)} bytes, from ${where}`,
    detail: {
      kind: words.audit,
      target: where,
      night: sweep.night,
      paths: removed.slice(0, AUDIT_PATHS_MAX).map((item) => item.path),
      bytes,
      reason: words.reason,
    },
  })
}

/** `move_grace`: a root moved from the older layout keeps its /tmp and caches this long. */
export const MOVE_GRACE_MS = 14 * DAY_MS

/** The dream log's line for a root the sweep leaves alone after its move. */
async function keptAfterMove(task: Task, root: string, night: string, times: { arrived: string; now: number }) {
  const ends = Date.parse(times.arrived) + MOVE_GRACE_MS
  const until = new Date(ends).toISOString().slice(0, 10)
  const tmp = path.join(root, 'rw', 'tmp')
  const row = { night, task_id: task.id, action: 'kept' as const, bytes: 0, folders: 0 }
  await cloneSweep.record({
    ...row,
    path: tmp,
    why: 'moved into its root lately',
    reason: `its /tmp and caches stay as they are until ${until}, ${String(MOVE_GRACE_MS / DAY_MS)} days after its move`,
  })
  if (ends - times.now > DAY_MS) {
    return
  }
  const entries = await entriesOf(tmp)
  const used = await lastUses(entries, 'clone', sweepJob(`tmp ${tmp}`))
  const due = entries.filter((_, i) => times.now + DAY_MS - (used[i] ?? times.now) >= TMP_IDLE_MS)
  for (const entry of due) {
    await cloneSweep.record({
      ...row,
      path: entry,
      why: 'goes the next night',
      reason: `the ${String(MOVE_GRACE_MS / DAY_MS)} days after its move end on ${until}; nobody touched it for two days by then`,
    })
  }
}

export interface RootSweepInput {
  night: string
  deadline: number
  now?: () => number
}

/**
 * One night's sweep of each covered agent's root while it is idle: /tmp entries nobody touched
 * for `tmp_idle`, and the caches in its home once it did no work for `cache_idle`. Nothing that
 * changed within a day, is in use or holds unsaved work goes; every removal passes owned-dirs.
 */
export async function sweepRoots(input: RootSweepInput): Promise<void> {
  const now = input.now ?? Date.now
  const all = await tasks.listAll()
  const merged = heldMerged(await heldPrs())
  const moved = new Map(
    (await rootMoves.all()).filter((row) => row.state === 'moved').map((row) => [row.task_id, row.at]),
  )
  for (const task of await sweptAgents()) {
    if (now() >= input.deadline) {
      return
    }
    if (typeof task.root !== 'string' || cleanRefusal(task) !== null || (await midMoveReason(task.id)) !== null) {
      continue
    }
    const arrived = moved.get(task.id)
    if (arrived !== undefined && now() - Date.parse(arrived) < MOVE_GRACE_MS) {
      await keptAfterMove(task, task.root, input.night, { arrived, now: now() })
      continue
    }
    const others = all.filter((other) => other.id !== task.id)
    const inside: NestedIn = { base: task.root, root: 'agents' }
    const sweep = { task, inside, others, night: input.night, deadline: input.deadline, now, merged }
    const tmp = path.join(task.root, 'rw', 'tmp')
    await report(sweep, 'tmp', await sweepTmp(sweep, tmp), tmp)
    const home = path.join(task.root, 'rw', 'home')
    await report(sweep, 'cache', await sweepCaches(sweep, home), home)
  }
}
