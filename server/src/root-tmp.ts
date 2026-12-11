import fs from 'node:fs'
import path from 'node:path'
import { DAY_MS, lastUses } from './dreams/idle.js'
import { folderUnsavedWork, reposIn } from './git-state.js'
import type { MergedPrCheck } from './merged-prs.js'
import { rootMoves, type RootMoveRow } from './store/root-moves.js'

/** `tmp_idle`: an entry of an agent's /tmp nobody touched this long goes while the agent is idle. */
export const TMP_IDLE_MS = 2 * DAY_MS
/** `move_grace`: a root moved from the older layout keeps its /tmp and caches this long. */
export const MOVE_GRACE_MS = 14 * DAY_MS

/** When a moved root's grace ends, or null when the move is not done or its grace is over. */
export function graceEnds(row: Pick<RootMoveRow, 'state' | 'at'> | undefined, at: number): number | null {
  if (row?.state !== 'moved') {
    return null
  }
  const ends = Date.parse(row.at) + MOVE_GRACE_MS
  return at < ends ? ends : null
}

/** When the agent's moved root's grace ends, or null; see graceEnds. */
export const moveGraceEnds = async (taskId: string, at = Date.now()): Promise<number | null> =>
  graceEnds(await rootMoves.get(taskId), at)

/** The day a grace ends, as the agent, Storage and the dream log name it. */
export const graceDay = (ends: number) => new Date(ends).toISOString().slice(0, 10)

/** Why a moved root's /tmp and caches stay during its grace. */
export const graceReason = (ends: number) =>
  `it stays until ${graceDay(ends)}, ${String(MOVE_GRACE_MS / DAY_MS)} days after the agent moved into its root`

/** Whether `dir` lies in the root's /tmp or home, which a moved root keeps during its grace. */
export function inTmpOrHome(root: string, dir: string): boolean {
  const rw = path.join(root, 'rw')
  return ['tmp', 'home'].some((name) => dir.startsWith(`${path.join(rw, name)}${path.sep}`))
}

/** A real file with its size or a folder, never a symlink, so no clean reaches through one. */
export async function kindOf(target: string): Promise<{ kind: 'file' | 'dir'; size: number } | null> {
  const stat = await fs.promises.lstat(target).catch(() => null)
  if (stat?.isDirectory() === true) {
    return { kind: 'dir', size: 0 }
  }
  return stat?.isFile() === true ? { kind: 'file', size: stat.size } : null
}

/** The real files and folders directly in a folder. */
export async function entriesOf(dir: string): Promise<string[]> {
  if ((await kindOf(dir))?.kind !== 'dir') {
    return []
  }
  const all = (await fs.promises.readdir(dir)).map((name) => path.join(dir, name))
  const kinds = await Promise.all(all.map(kindOf))
  return all.filter((_, i) => kinds[i] !== null)
}

/** The entries of a /tmp nobody touched for `tmp_idle`, read in the storage worker as `name`. */
export async function idleTmpEntries(tmp: string, at: number, name: string): Promise<string[]> {
  const entries = await entriesOf(tmp)
  const used = await lastUses(entries, 'clone', name)
  return entries.filter((_, i) => at - (used[i] ?? at) >= TMP_IDLE_MS)
}

/** Why a /tmp folder must stay: work git has not saved in a repository in it; else null. */
export async function unsavedInTmp(target: string, merged: MergedPrCheck, name: string): Promise<string | null> {
  if ((await kindOf(target))?.kind !== 'dir') {
    return null
  }
  const repos = await reposIn(target, name)
  return repos?.length === 0 ? null : folderUnsavedWork(target, merged, repos)
}
