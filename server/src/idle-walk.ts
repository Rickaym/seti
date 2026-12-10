import fs from 'node:fs'
import path from 'node:path'
import { REBUILDABLE_DIRS, REBUILDABLE_IF_IGNORED } from '@seti/shared'
import { isRepoRoot } from './git-dirs.js'

/** What one look through a path found: its size, its newest use and change, and whether it ended. */
export interface Look {
  bytes: number
  used: number
  changed: number
  capped: boolean
}

/** A file or folder unused long enough, as Seti listed it before the dream. */
export interface Unused {
  path: string
  bytes: number
  /** Its newest change when listed; Seti refuses it if anything in it changed since. */
  changed: number
  used: number
}

/** A folder to look through for long-unused files, and the names at its top that stay. */
interface UnusedRootWire {
  dir: string
  keep: readonly string[]
}

/** The long-unused list, and the entries read when a cap or a stop cut the look short. */
export interface UnusedList {
  items: Unused[]
  cut: number | null
}

/** What the unused look is asked: who listed, its cutoff, and when it stops. */
export interface UnusedAsk {
  roots: readonly UnusedRootWire[]
  cutoff: number
  minBytes: number
  max: number
  caps: { entries: number; ms: number }
}

/**
 * How a folder's use is judged: with its project when rebuildable, with git's marks for a clone;
 * `changed` reads only changes, never reads, so Seti's own looks into a clone do not count.
 */
export type UseKind = 'rebuildable' | 'clone' | 'changed'

/** A path whose subtree holds more entries than this counts as in use. */
const SUBTREE_MAX = 20_000
const DEPTH_MAX = 4
/** Entries read between rests, so a cancel or the time cap is heard while a walk runs. */
const YIELD_EVERY = 1024
/** Entries directly in a folder that its shallow use reads; its own time covers the rest. */
const SHALLOW_MAX = 10_000

const SKIPPED = new Set<string>(['.git', ...REBUILDABLE_DIRS, ...REBUILDABLE_IF_IGNORED, '.venv', 'venv'])

/** When a path was last used: a file's last change or read, a folder's last change. */
function usedMs(stat: fs.Stats): number {
  return stat.isDirectory() ? stat.mtimeMs : Math.max(stat.mtimeMs, stat.atimeMs)
}

/** A path's own stat, or undefined when it cannot be read, as past a file that is not a folder. */
function lstat(target: string): fs.Stats | undefined {
  try {
    return fs.lstatSync(target, { throwIfNoEntry: false })
  } catch {
    return undefined
  }
}

const rest = async () =>
  new Promise<void>((resolve) => {
    setImmediate(resolve)
  })

/** Up to `room` names directly in a folder, read a few at a time; none when it cannot be read. */
function names(dir: string, room: number): { names: string[]; more: boolean } {
  const found: string[] = []
  let handle: fs.Dir
  try {
    handle = fs.opendirSync(dir, { bufferSize: 256 })
  } catch {
    return { names: found, more: false }
  }
  try {
    for (let entry = handle.readSync(); entry !== null; entry = handle.readSync()) {
      if (found.length >= room) {
        return { names: found, more: true }
      }
      found.push(entry.name)
    }
  } catch {
    return { names: found, more: false }
  } finally {
    handle.closeSync()
  }
  return { names: found, more: false }
}

/** Where listing goes on inside a folder: the depth of its entries and the names at a root's top. */
interface Lister {
  depth: number
  keep: ReadonlySet<string>
  cutoff: number
  minBytes: number
}

interface Visited {
  look: Look
  /** The entries of the subtree, the path itself included. */
  count: number
  complete: boolean
  found: Unused[]
}

const NO_KEEP: ReadonlySet<string> = new Set()

/** One walk's budget of entries and time, shared by everything it looks through. */
class Walker {
  seen = 0
  stopped = false
  private readonly entries: number
  private readonly until: number
  private readonly stop: () => boolean

  constructor(entries: number, ms: number, stop: () => boolean) {
    this.entries = entries
    this.until = Date.now() + ms
    this.stop = stop
  }

  get left(): number {
    return Math.max(0, this.entries - this.seen)
  }

  /** Counts one entry; false once the walk must stop. */
  async take(): Promise<boolean> {
    this.seen += 1
    if (this.seen >= this.entries) {
      this.stopped = true
    } else if (this.seen % YIELD_EVERY === 0) {
      await rest()
      this.stopped = Date.now() > this.until || this.stop()
    }
    return !this.stopped
  }

  /**
   * A path's subtree, never past a symlink, and what is unused in it when listing. Without a
   * lister the subtree only counts toward its parent, so it stops once it holds over `room`.
   */
  async visit(target: string, stat: fs.Stats, lister: Lister | null, room = Infinity): Promise<Visited> {
    const look: Look = { bytes: 0, used: usedMs(stat), changed: stat.mtimeMs, capped: false }
    if (!stat.isDirectory()) {
      return { look: { ...look, bytes: stat.size }, count: 1, complete: true, found: [] }
    }
    const listed = names(target, this.left)
    const into: Visited = { look, count: 1, complete: !listed.more, found: [] }
    for (const name of listed.names) {
      const added = (await this.take()) ? await this.child(path.join(target, name), lister, into.count) : null
      if (added !== null) {
        into.count += added.count
        into.complete &&= added.complete
        into.look = merged(into.look, added.look)
        into.found.push(...added.found)
      }
      if (added === null || this.stopped) {
        into.complete = false
        break
      }
      if (into.count > room) {
        return { ...into, look: { ...into.look, capped: true } }
      }
    }
    return { ...into, look: { ...into.look, capped: into.count > SUBTREE_MAX || !into.complete } }
  }

  /** What one entry adds to its folder; `count` is the folder's entries so far. */
  private async child(full: string, lister: Lister | null, count: number): Promise<Visited> {
    const stat = lstat(full)
    if (stat === undefined || stat.isSymbolicLink()) {
      return { look: NOTHING, count: 1, complete: true, found: [] }
    }
    const listable = lister !== null && listableEntry(full, stat, lister)
    if (!listable && lister?.depth === 0) {
      return { look: NOTHING, count: 1, complete: true, found: [] }
    }
    const inner =
      listable && lister.depth + 1 < DEPTH_MAX ? { ...lister, depth: lister.depth + 1, keep: NO_KEEP } : null
    const room = listable ? SUBTREE_MAX : SUBTREE_MAX + 1 - count
    const sub = await this.visit(full, stat, inner, inner === null ? room : Infinity)
    return listable ? unusedOf(full, sub, lister) : sub
  }
}

/** The entry whole when nothing in it was used since the cutoff; else what is unused inside. */
function unusedOf(full: string, sub: Visited, lister: Lister): Visited {
  if (!sub.complete || sub.look.capped || sub.look.used >= lister.cutoff) {
    return sub
  }
  const { bytes, changed, used } = sub.look
  return { ...sub, found: bytes >= lister.minBytes ? [{ path: full, bytes, changed, used }] : [] }
}

const NOTHING: Look = { bytes: 0, used: 0, changed: 0, capped: false }

const merged = (a: Look, b: Look): Look => ({
  bytes: a.bytes + b.bytes,
  used: Math.max(a.used, b.used),
  changed: Math.max(a.changed, b.changed),
  capped: a.capped,
})

/** Whether an entry may be listed: not rebuildable, kept at a root's top, or a checkout. */
function listableEntry(full: string, stat: fs.Stats, lister: Lister): boolean {
  const name = path.basename(full)
  if (SKIPPED.has(name) || (lister.depth === 0 && lister.keep.has(name))) {
    return false
  }
  return !(stat.isDirectory() && isRepoRoot(full))
}

/**
 * The largest files and folders in the roots that nobody used since `cutoff`, outside any git
 * checkout and past rebuildable folders. A folder counts whole when nothing in it was used. One
 * walk reads each entry once and stops at its caps or when `stop` says so; a cut list says where.
 */
export async function unusedIn(ask: UnusedAsk, stop: () => boolean): Promise<UnusedList> {
  const walker = new Walker(ask.caps.entries, ask.caps.ms, stop)
  const items: Unused[] = []
  for (const root of ask.roots) {
    const stat = lstat(root.dir)
    if (stat?.isDirectory() !== true || isRepoRoot(root.dir) || walker.stopped) {
      continue
    }
    const lister = { depth: 0, keep: new Set(root.keep), cutoff: ask.cutoff, minBytes: ask.minBytes }
    items.push(...(await walker.visit(root.dir, stat, lister)).found)
  }
  return {
    items: items.toSorted((a, b) => b.bytes - a.bytes).slice(0, ask.max),
    cut: walker.stopped ? walker.seen : null,
  }
}

/** Looks through a file or folder, never past a symlink, at most `SUBTREE_MAX` entries. */
export async function lookAt(target: string, stop: () => boolean): Promise<Look> {
  const stat = lstat(target)
  if (stat === undefined || stat.isSymbolicLink()) {
    return { bytes: 0, used: 0, changed: 0, capped: false }
  }
  const walker = new Walker(SUBTREE_MAX + 1, 60_000, stop)
  const { look } = await walker.visit(target, stat, null)
  return look
}

/** The newest use of a folder and of what lies directly in it, never following a symlink. */
function shallowUse(dir: string, used: (stat: fs.Stats) => number = usedMs): number {
  const self = lstat(dir)
  let newest = self === undefined ? 0 : used(self)
  for (const name of names(dir, SHALLOW_MAX).names) {
    const stat = lstat(path.join(dir, name))
    newest = stat === undefined ? newest : Math.max(newest, used(stat))
  }
  return newest
}

const changedMs = (stat: fs.Stats) => stat.mtimeMs

/** Files git touches whenever someone works in a checkout. */
const GIT_MARKS = ['index', 'HEAD', 'FETCH_HEAD', 'ORIG_HEAD', path.join('logs', 'HEAD')]

/** A folder's last use: its top, and its project's top or git's marks in it. */
function lastUse(dir: string, kind: UseKind): number {
  if (kind === 'rebuildable') {
    return Math.max(shallowUse(dir), shallowUse(path.dirname(dir)))
  }
  const marks = GIT_MARKS.map((name) => lstat(path.join(dir, '.git', name))?.mtimeMs ?? 0)
  return Math.max(shallowUse(dir, kind === 'changed' ? changedMs : usedMs), ...marks)
}

/** Each folder's last use, resting between folders so a cancel is heard. */
export async function lastUses(dirs: readonly string[], kind: UseKind, stop: () => boolean): Promise<number[]> {
  const out: number[] = []
  for (const dir of dirs) {
    if (stop()) {
      throw new Error('the look was cancelled')
    }
    out.push(lastUse(dir, kind))
    await rest()
  }
  return out
}
