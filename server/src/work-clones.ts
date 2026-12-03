import fs from 'node:fs'
import path from 'node:path'
import { SCRATCH_ROOT } from './config.js'
import { folderUnsavedWork } from './git-state.js'
import { folderClaims } from './store/folder-claims.js'

/** A folder's birth time in whole milliseconds; null where the filesystem does not keep one. */
export function bornMs(dir: string): number | null {
  const stat = fs.lstatSync(dir, { throwIfNoEntry: false })
  if (stat?.isDirectory() !== true) {
    return null
  }
  const born = Math.floor(stat.birthtimeMs)
  return born > 0 ? born : null
}

/**
 * The folders of the work root that one agent owns by its claim, each mapped to that agent. A
 * claim counts while the folder it was made for is there, known by its birth time; a folder two
 * agents claimed belongs to neither.
 */
export async function ownedClones(): Promise<Map<string, string>> {
  const claimants = new Map<string, string[]>()
  for (const claim of await folderClaims.all()) {
    if (path.dirname(claim.dir) === SCRATCH_ROOT && bornMs(claim.dir) === claim.born_ms) {
      claimants.set(claim.dir, [...(claimants.get(claim.dir) ?? []), claim.task_id])
    }
  }
  const owned = new Map<string, string>()
  for (const [dir, ids] of claimants) {
    const [only] = ids
    if (ids.length === 1 && only !== undefined) {
      owned.set(dir, only)
    }
  }
  return owned
}

/** The folders each agent owns by its claim, by agent. */
export async function clonesByTask(): Promise<Map<string, string[]>> {
  const byTask = new Map<string, string[]>()
  for (const [dir, taskId] of await ownedClones()) {
    byTask.set(taskId, [...(byTask.get(taskId) ?? []), dir])
  }
  return byTask
}

export const clonesOf = async (taskId: string): Promise<string[]> => (await clonesByTask()).get(taskId) ?? []

/** The agent's clones whose work is all on a remote, which a dream may offer for the trash. */
export async function mergedClones(taskId: string): Promise<string[]> {
  const merged: string[] = []
  for (const dir of await clonesOf(taskId)) {
    if ((await folderUnsavedWork(dir)) === null) {
      merged.push(dir)
    }
  }
  return merged
}
