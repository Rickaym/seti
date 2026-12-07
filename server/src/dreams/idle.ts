import type { Look, UnusedList, UseKind } from '../idle-walk.js'
import { storageWorker } from '../storage-worker.js'

export type { Unused, UnusedList } from '../idle-walk.js'

export const DAY_MS = 24 * 60 * 60_000
/** Rebuildable output a week unused: a rebuild costs minutes, the space is worth more. */
export const REBUILDABLE_IDLE_DAYS = 7
/** A clone with all its work on a remote, a week untouched: cloning it again takes a minute. */
export const CLONE_IDLE_DAYS = 7
/** Anything else two weeks untouched: long enough that a scratch file is forgotten. */
const TRASH_IDLE_DAYS = 14
/** Smaller files are not worth a dream's steps; the tidy is about footprint. */
const LISTED_MIN_BYTES = 1024 ** 2
/** The most long-unused items a dream is shown, the largest first. */
const LISTED_MAX = 30
/** `tidy_scan`: how far the look for long-unused files goes before the list is cut short. */
const UNUSED_CAPS = { entries: 500_000, ms: 60_000 }
/** How long a look at one path or a batch of use checks may run in the storage worker. */
const LOOK_TIMEOUT_MS = 2 * 60_000

/** A folder to look through for long-unused files, and the names at its top that stay. */
export interface UnusedRoot {
  dir: string
  keep: ReadonlySet<string>
}

/** The name the storage worker knows a dream's job by, so stopping the dream cancels it. */
export const dreamJob = (taskId: string, what: string) => `dream ${taskId} ${what}`

/**
 * The largest files and folders in the agent's own folders that nobody used for
 * `TRASH_IDLE_DAYS`, read in the storage worker; `cut` says where its caps stopped the look.
 */
export async function unusedFiles(roots: readonly UnusedRoot[], name: string, at = Date.now()): Promise<UnusedList> {
  const ask = {
    roots: roots.map((root) => ({ dir: root.dir, keep: [...root.keep] })),
    cutoff: at - TRASH_IDLE_DAYS * DAY_MS,
    minBytes: LISTED_MIN_BYTES,
    max: LISTED_MAX,
    caps: UNUSED_CAPS,
  }
  return storageWorker.run(name, { kind: 'unused', ask }, { timeoutMs: UNUSED_CAPS.ms * 3 })
}

/** Looks through a file or folder in the storage worker, at most `SUBTREE_MAX` entries. */
export async function lookAt(target: string, name: string): Promise<Look> {
  return storageWorker.run(name, { kind: 'look', target }, { timeoutMs: LOOK_TIMEOUT_MS })
}

/** Each folder's last use, read in the storage worker. */
export async function lastUses(dirs: readonly string[], use: UseKind, name: string): Promise<number[]> {
  if (dirs.length === 0) {
    return []
  }
  return storageWorker.run(name, { kind: 'used', dirs, use }, { timeoutMs: LOOK_TIMEOUT_MS })
}

/** The line a cut list carries beside the digest and in the report. */
export const cutLine = (cut: number) =>
  `Seti stopped looking after ${cut.toLocaleString('en-US')} entries, so the list of long-unused files is cut short.`

/** The list as the dream reads it, beside its digest. */
export function unusedText(list: UnusedList, at = Date.now()): string {
  const lines = list.items.map((item) => {
    const days = Math.floor((at - item.used) / DAY_MS)
    return `- ${item.path}: ${String(Math.round(item.bytes / 1024 ** 2))} MB, unused ${String(days)} days`
  })
  const cut = list.cut === null ? '' : `\n${cutLine(list.cut)}\n`
  return `# Files unused ${String(TRASH_IDLE_DAYS)} days or more\n\n${lines.join('\n')}\n${cut}`
}
