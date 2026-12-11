import path from 'node:path'
import type { Task } from '@seti/shared'
import { heldMerged, heldPrs } from './dreams/clone-prs.js'
import { graceReason, idleTmpEntries, kindOf, moveGraceEnds, unsavedInTmp } from './root-tmp.js'
import { cachedSize } from './size-cache.js'

/** One /tmp entry Clean takes: a file's own size, or a folder's last measured one. */
interface TmpTarget {
  dir: string
  bytes: number | null
  /** A file's size is known at once; a folder's waits for its walk. */
  file: boolean
}

/** What Clean takes from a rooted agent's /tmp, what stays and why, and when a move's grace ends. */
export interface RootClean {
  tmp: TmpTarget[]
  kept: { dir: string; reason: string }[]
  graceEnds: number | null
}

const NONE: RootClean = { tmp: [], kept: [], graceEnds: null }

/**
 * The part of Clean a root adds: the entries of its /tmp nobody touched for `tmp_idle` that hold
 * no unsaved work, as the nightly sweep takes them. During a moved root's grace it takes nothing
 * from its /tmp, and the caller keeps what lies in its home too.
 */
export async function rootClean(task: Task, at = Date.now()): Promise<RootClean> {
  if (typeof task.root !== 'string') {
    return NONE
  }
  const tmp = path.join(task.root, 'rw', 'tmp')
  const graceEnds = await moveGraceEnds(task.id, at)
  if (graceEnds !== null) {
    return { tmp: [], kept: [{ dir: tmp, reason: graceReason(graceEnds) }], graceEnds }
  }
  const merged = heldMerged(await heldPrs())
  const plan: RootClean = { tmp: [], kept: [], graceEnds: null }
  for (const entry of await idleTmpEntries(tmp, at, `clean tmp ${tmp}`)) {
    const unsaved = await unsavedInTmp(entry, merged, `clean repos ${entry}`)
    const found = unsaved === null ? await kindOf(entry) : null
    if (unsaved !== null) {
      plan.kept.push({ dir: entry, reason: unsaved })
    } else if (found !== null) {
      const file = found.kind === 'file'
      plan.tmp.push({ dir: entry, file, bytes: file ? found.size : (cachedSize(entry)?.bytes ?? null) })
    }
  }
  return plan
}
