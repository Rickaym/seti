import fs from 'node:fs'
import path from 'node:path'
import { REBUILDABLE_DIRS, REBUILDABLE_IF_IGNORED } from '@seti/shared'
import { isRepoRoot } from '../git-dirs.js'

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
/** The most entries one look through a folder takes; past it the folder counts as in use. */
const WALK_MAX = 20_000
const DEPTH_MAX = 4

const SKIPPED = new Set<string>(['.git', ...REBUILDABLE_DIRS, ...REBUILDABLE_IF_IGNORED, '.venv', 'venv'])

/** When a path was last used: a file's last change or read, a folder's last change. */
function usedMs(stat: fs.Stats): number {
  return stat.isDirectory() ? stat.mtimeMs : Math.max(stat.mtimeMs, stat.atimeMs)
}

const lstat = (target: string) => fs.lstatSync(target, { throwIfNoEntry: false })

function entries(dir: string): fs.Dirent[] {
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return []
  }
}

/** The newest use of a folder and of what lies directly in it, never following a symlink. */
function shallowUse(dir: string): number {
  let newest = 0
  const self = lstat(dir)
  if (self !== undefined) {
    newest = usedMs(self)
  }
  for (const entry of entries(dir)) {
    const stat = lstat(path.join(dir, entry.name))
    newest = stat === undefined ? newest : Math.max(newest, usedMs(stat))
  }
  return newest
}

/** A rebuildable folder's last use: its own top level, and the project folder it serves. */
export const rebuildableUse = (dir: string): number => Math.max(shallowUse(dir), shallowUse(path.dirname(dir)))

/** Files git touches whenever someone works in a checkout. */
const GIT_MARKS = ['index', 'HEAD', 'FETCH_HEAD', 'ORIG_HEAD', path.join('logs', 'HEAD')]

/** A clone's last use: its top level and git's own record of work in it. */
export function cloneUse(dir: string): number {
  const marks = GIT_MARKS.map((name) => lstat(path.join(dir, '.git', name))?.mtimeMs ?? 0)
  return Math.max(shallowUse(dir), ...marks)
}

/** What one look through a path found: its size, its newest use and change, and whether it ended. */
export interface Look {
  bytes: number
  used: number
  changed: number
  capped: boolean
}

/** Looks through a file or folder, never past a symlink, at most `WALK_MAX` entries. */
export function look(target: string): Look {
  const found: Look = { bytes: 0, used: 0, changed: 0, capped: false }
  const queue = [target]
  let seen = 0
  for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
    seen += 1
    if (seen > WALK_MAX) {
      return { ...found, capped: true }
    }
    const stat = lstat(next)
    if (stat === undefined || stat.isSymbolicLink()) {
      continue
    }
    found.used = Math.max(found.used, usedMs(stat))
    found.changed = Math.max(found.changed, stat.mtimeMs)
    if (stat.isDirectory()) {
      queue.push(...entries(next).map((entry) => path.join(next, entry.name)))
    } else {
      found.bytes += stat.size
    }
  }
  return found
}

/** A file or folder unused for `TRASH_IDLE_DAYS`, as Seti listed it before the dream. */
export interface Unused {
  path: string
  bytes: number
  /** Its newest change when listed; Seti refuses it if anything in it changed since. */
  changed: number
  used: number
}

interface Gathering {
  cutoff: number
  keep: ReadonlySet<string>
  out: Unused[]
}

function gather(dir: string, depth: number, into: Gathering): void {
  const { cutoff, keep, out } = into
  for (const entry of entries(dir)) {
    const target = path.join(dir, entry.name)
    if (entry.isSymbolicLink() || SKIPPED.has(entry.name) || (depth === 0 && keep.has(entry.name))) {
      continue
    }
    if (entry.isDirectory() && isRepoRoot(target)) {
      continue
    }
    const found = look(target)
    if (!found.capped && found.used < cutoff) {
      out.push({ path: target, bytes: found.bytes, changed: found.changed, used: found.used })
    } else if (entry.isDirectory() && depth + 1 < DEPTH_MAX) {
      gather(target, depth + 1, into)
    }
  }
}

/** A folder to look through for long-unused files, and the names at its top that stay. */
export interface UnusedRoot {
  dir: string
  keep: ReadonlySet<string>
}

/**
 * The largest files and folders in the agent's own folders that nobody used for
 * `TRASH_IDLE_DAYS`, outside any git checkout and past rebuildable folders, which Seti removes
 * on its own. A folder counts whole when nothing in it was used.
 */
export function unusedFiles(roots: readonly UnusedRoot[], at = Date.now()): Unused[] {
  const cutoff = at - TRASH_IDLE_DAYS * DAY_MS
  const out: Unused[] = []
  for (const root of roots.filter((r) => lstat(r.dir)?.isDirectory() === true && !isRepoRoot(r.dir))) {
    gather(root.dir, 0, { cutoff, keep: root.keep, out })
  }
  return out
    .filter((item) => item.bytes >= LISTED_MIN_BYTES)
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, LISTED_MAX)
}

/** The list as the dream reads it, beside its digest. */
export function unusedText(items: readonly Unused[], at = Date.now()): string {
  const lines = items.map((item) => {
    const days = Math.floor((at - item.used) / DAY_MS)
    return `- ${item.path}: ${String(Math.round(item.bytes / 1024 ** 2))} MB, unused ${String(days)} days`
  })
  return `# Files unused ${String(TRASH_IDLE_DAYS)} days or more\n\n${lines.join('\n')}\n`
}
