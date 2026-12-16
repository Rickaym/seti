import fs from 'node:fs'
import path from 'node:path'

/**
 * How a folder's use is judged: with its project when rebuildable, with git's marks for a clone;
 * `changed` reads only changes, never reads, so Seti's own looks into a clone do not count.
 */
export type UseKind = 'rebuildable' | 'clone' | 'changed'

/** Entries directly in a folder that its shallow use reads; its own time covers the rest. */
const SHALLOW_MAX = 10_000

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
