import path from 'node:path'
import { SCRATCH_ROOT } from './config.js'
import { storageWorker } from './storage-worker.js'
import { folderClaims } from './store/folder-claims.js'

/** How long reading the claimed folders' birth times may run in the storage worker. */
const BORN_TIMEOUT_MS = 60_000

/**
 * The folders of the work root that one agent owns by its claim, each mapped to that agent. A
 * claim counts while the folder it was made for is there, known by its birth time; a folder two
 * agents claimed belongs to neither.
 */
export async function ownedClones(): Promise<Map<string, string>> {
  const claims = (await folderClaims.all()).filter((claim) => path.dirname(claim.dir) === SCRATCH_ROOT)
  const dirs = claims.map((claim) => claim.dir)
  const born =
    dirs.length === 0 ? [] : await storageWorker.run('claims', { kind: 'born', dirs }, { timeoutMs: BORN_TIMEOUT_MS })
  const claimants = new Map<string, string[]>()
  claims.forEach((claim, i) => {
    if (born[i] === claim.born_ms) {
      claimants.set(claim.dir, [...(claimants.get(claim.dir) ?? []), claim.task_id])
    }
  })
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
