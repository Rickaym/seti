import type { UseKind } from '../idle-walk.js'
import { storageWorker } from '../storage-worker.js'

export const DAY_MS = 24 * 60 * 60_000
/** Rebuildable output a week unused: a rebuild costs minutes, the space is worth more. */
export const REBUILDABLE_IDLE_DAYS = 7
/** How long a batch of use checks may run in the storage worker. */
const LOOK_TIMEOUT_MS = 2 * 60_000

/** The name the storage worker knows a job of Storage's nightly clean by. */
export const sweepJob = (what: string) => `storage nightly ${what}`

/** Each folder's last use, read in the storage worker. */
export async function lastUses(dirs: readonly string[], use: UseKind, name: string): Promise<number[]> {
  if (dirs.length === 0) {
    return []
  }
  return storageWorker.run(name, { kind: 'used', dirs, use }, { timeoutMs: LOOK_TIMEOUT_MS })
}
