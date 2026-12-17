import fs from 'node:fs'
import path from 'node:path'
import { REBUILDABLE_DIRS, REBUILDABLE_IF_IGNORED } from '@seti/shared'
import { isRepoRoot } from './git-dirs.js'
import type { NestedIn } from './owned-dirs.js'

/** Entries directly in a folder that its last change looks at; the folder's own time covers more. */
const CHANGE_ENTRIES_MAX = 10_000

function openOrNull(dir: string): fs.Dir | null {
  try {
    return fs.opendirSync(dir)
  } catch {
    return null
  }
}

/** When the folder or anything directly in it last changed, reading at most a few entries. */
export function lastChange(dir: string): number {
  let newest = fs.lstatSync(dir, { throwIfNoEntry: false })?.mtimeMs ?? 0
  const handle = openOrNull(dir)
  if (handle === null) {
    return newest
  }
  try {
    let read = 0
    let entry = handle.readSync()
    while (entry !== null && read < CHANGE_ENTRIES_MAX) {
      newest = Math.max(newest, fs.lstatSync(path.join(dir, entry.name), { throwIfNoEntry: false })?.mtimeMs ?? 0)
      read += 1
      entry = handle.readSync()
    }
  } finally {
    handle.closeSync()
  }
  return newest
}

/** A folder's birth time in whole milliseconds; null where the filesystem does not keep one. */
export function bornMs(dir: string): number | null {
  const stat = fs.lstatSync(dir, { throwIfNoEntry: false })
  if (stat?.isDirectory() !== true) {
    return null
  }
  const born = Math.floor(stat.birthtimeMs)
  return born > 0 ? born : null
}

const REPO_DEPTH = 3
const REPO_DIRS_MAX = 5000
const SKIPPED = new Set<string>(['.git', ...REBUILDABLE_DIRS])

/** The folder opened for reading; null when it is gone, undefined when it cannot be read. */
function openToSearch(dir: string): fs.Dir | null | undefined {
  try {
    return fs.opendirSync(dir)
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? null : undefined
  }
}

/**
 * The folders directly in `dir` a repository search enters; none when it is gone, null past
 * `room` of them or when it cannot be read, so the search counts as incomplete.
 */
function subfolders(dir: string, room: number): string[] | null {
  const handle = openToSearch(dir)
  if (handle === undefined) {
    return null
  }
  if (handle === null) {
    return []
  }
  const found: string[] = []
  try {
    for (let entry = handle.readSync(); entry !== null; entry = handle.readSync()) {
      if (entry.isDirectory() && !SKIPPED.has(entry.name)) {
        found.push(path.join(dir, entry.name))
      }
      if (found.length > room) {
        return null
      }
    }
  } catch {
    return null
  } finally {
    handle.closeSync()
  }
  return found
}

/** Whether `dir` tops a repository; null when it cannot be read to tell. */
function repoTopOrUnread(dir: string): boolean | null {
  try {
    return isRepoRoot(dir)
  } catch {
    return null
  }
}

/** The repositories a few levels into `dir`; null when it held too many or unreadable folders. */
export function reposWithin(dir: string): string[] | null {
  const found: string[] = []
  const queue = [{ dir, depth: 0 }]
  let listed = 1
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    const top = repoTopOrUnread(next.dir)
    if (top === null) {
      return null
    }
    if (top) {
      found.push(next.dir)
    }
    if (next.depth >= REPO_DEPTH) {
      continue
    }
    const inside = subfolders(next.dir, REPO_DIRS_MAX - listed)
    if (inside === null) {
      return null
    }
    listed += inside.length
    const depth = next.depth + 1
    queue.push(...inside.map((sub) => ({ dir: sub, depth })))
  }
  return found
}

/** What a search of each entry of some folders found, and the folders it could not search. */
export interface ReposFound {
  repos: string[]
  unsearched: string[]
}

/**
 * The repositories in each folder directly in `dirs`, each entry searched as `reposWithin` does
 * with room of its own. A folder in `dirs` that is missing or no real folder is skipped; one, or
 * an entry, with too many folders to search is named in `unsearched`.
 */
export function reposInEntries(dirs: readonly string[]): ReposFound {
  const found: ReposFound = { repos: [], unsearched: [] }
  for (const dir of dirs) {
    if (fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory() !== true) {
      continue
    }
    const entries = subfolders(dir, REPO_DIRS_MAX)
    if (entries === null) {
      found.unsearched.push(dir)
      continue
    }
    for (const entry of entries) {
      const repos = reposWithin(entry)
      if (repos === null) {
        found.unsearched.push(entry)
      } else {
        found.repos.push(...repos)
      }
    }
  }
  return found
}

const ALWAYS = new Set<string>(REBUILDABLE_DIRS)
const IF_IGNORED = new Set<string>(REBUILDABLE_IF_IGNORED)
const VIRTUALENVS = new Set(['.venv', 'venv'])
const FIND_DEPTH = 6
const FIND_DIRS_MAX = 20_000

/** Rebuildable by its name, rebuildable only where git ignores it, or neither. */
export type RebuildableKind = 'always' | 'ignored'

/** What a folder's name, and for a virtualenv its marker file, make it. */
export function rebuildableKind(dir: string): RebuildableKind | null {
  const name = path.basename(dir)
  if (VIRTUALENVS.has(name)) {
    return fs.existsSync(path.join(dir, 'pyvenv.cfg')) ? 'always' : null
  }
  if (ALWAYS.has(name)) {
    return 'always'
  }
  return IF_IGNORED.has(name) ? 'ignored' : null
}

export interface Candidate {
  dir: string
  kind: RebuildableKind
}

/** Seti's per-agent state: sockets, ssh files, run state and the user's agent-terminal state. */
const STATE_OWN = ['run', 'ssh', 'ssh-agent', 'ssh-master', 'ssh-mux', 'ssh-jumps', 'terminal-state']
/** What a sandbox folder keeps besides its home and /tmp. */
const SANDBOX_OWN = new Set([...STATE_OWN, 'tmp'])
/** What an agent's root keeps beside its rw folder and files: Seti's state and its secrets. */
const ROOT_OWN = new Set([...STATE_OWN, 'secrets', 'maintenance'])
const TMP = new Set(['tmp'])
const NONE = new Set<string>()

/** The folders in `dir` Clean never enters: Seti's own state, and the /tmp it empties whole. */
function ownIn(dir: string, { base, root }: NestedIn): ReadonlySet<string> {
  if (root === 'sandbox' && dir === base) {
    return SANDBOX_OWN
  }
  if (root !== 'agents') {
    return NONE
  }
  if (dir === base) {
    return ROOT_OWN
  }
  return dir === path.join(base, 'rw') ? TMP : NONE
}

function readEntries(dir: string): fs.Dirent[] {
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return []
  }
}

/**
 * A sandbox's /tmp, which Clean empties whole when it holds anything. A root's /tmp stays: Clean
 * takes only its entries nobody touched lately, which the plan reads apart from this walk.
 */
function sandboxTmp({ base, root }: NestedIn): Candidate[] {
  const tmp = path.join(base, 'tmp')
  return root === 'sandbox' && readEntries(tmp).length > 0 ? [{ dir: tmp, kind: 'always' }] : []
}

/**
 * The rebuildable folders in an agent folder, or in the folder `from` inside it, a few levels
 * down, never past a symlink, a `.git` folder or another rebuildable folder. `capped` when the
 * folder held too many to look through.
 */
export function findCandidates(inside: NestedIn, from = inside.base): { candidates: Candidate[]; capped: boolean } {
  const candidates = from === inside.base ? sandboxTmp(inside) : []
  const queue = [{ dir: from, depth: 0 }]
  let visited = 0
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    visited += 1
    if (visited > FIND_DIRS_MAX) {
      return { candidates, capped: true }
    }
    const own = ownIn(next.dir, inside)
    for (const entry of readEntries(next.dir)) {
      if (!entry.isDirectory() || entry.name === '.git' || own.has(entry.name)) {
        continue
      }
      const dir = path.join(next.dir, entry.name)
      const kind = rebuildableKind(dir)
      if (kind !== null) {
        candidates.push({ dir, kind })
      } else if (next.depth + 1 < FIND_DEPTH) {
        queue.push({ dir, depth: next.depth + 1 })
      }
    }
  }
  return { candidates, capped: false }
}
