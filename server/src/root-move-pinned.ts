import fs from 'node:fs'
import path from 'node:path'
import { CLAUDE_HOME, SANDBOX_ROOT, SCRATCH_ROOT, WORKTREE_ROOT } from './config.js'
import { within } from './path-within.js'
import { WORKSPACE_ROOT } from './workspace/dir.js'

const lstat = (target: string) => fs.lstatSync(target, { throwIfNoEntry: false })

/** The path below `base` with every link resolved in `base` alone, as a kernel path would read. */
const expectedReal = (file: string, base: string) => path.join(fs.realpathSync(base), path.relative(base, file))

/**
 * Opens a file only as a plain file with one name at its own path below `base`, checked on the
 * open descriptor: no link as its last part (O_NOFOLLOW) or on its way below `base`, so a link an
 * agent planted cannot lead a write of Seti's elsewhere. Throws otherwise.
 */
function openPinned(file: string, base: string, flags: number): number {
  if (!within(file, base) || file === base) {
    throw new Error(`${file} is not in ${base}`)
  }
  const fd = fs.openSync(file, flags | fs.constants.O_NOFOLLOW)
  try {
    const stat = fs.fstatSync(fd)
    const real = fs.readlinkSync(`/proc/self/fd/${String(fd)}`)
    if (!stat.isFile() || stat.nlink !== 1 || real !== expectedReal(file, base)) {
      throw new Error(`${file} is not a plain file in ${base}`)
    }
    return fd
  } catch (e) {
    fs.closeSync(fd)
    throw e
  }
}

/** Reads a pointer file that must be a plain file at its own path below `base`. */
export function readPinned(file: string, base: string): string {
  const fd = openPinned(file, base, fs.constants.O_RDONLY)
  try {
    return fs.readFileSync(fd, 'utf8')
  } finally {
    fs.closeSync(fd)
  }
}

/** Replaces the text of a pointer file that must be a plain file at its own path below `base`. */
export function writePinned(file: string, base: string, text: string): void {
  const fd = openPinned(file, base, fs.constants.O_WRONLY)
  try {
    fs.ftruncateSync(fd, 0)
    fs.writeSync(fd, text, 0)
  } finally {
    fs.closeSync(fd)
  }
}

/** The folders of the older layout Seti made, which no agent sees whole and none can replace. */
const OLD_ROOTS = [SCRATCH_ROOT, WORKTREE_ROOT, SANDBOX_ROOT, WORKSPACE_ROOT, path.join(CLAUDE_HOME, 'projects')]

/**
 * Throws unless every part of `target` below its base is no link, besides the links the move made
 * (`ownLinks`, by path to target): the base is the agent's root for a path in it, else the folder
 * of the older layout that holds it. A rename back from the root checks its source and its
 * destination's folder, which an agent could have replaced while it was idle.
 */
export function requireNoLinkBelow(
  target: string,
  root: string,
  ownLinks: ReadonlyMap<string, string> = new Map(),
): void {
  const base = within(target, root) ? root : OLD_ROOTS.find((dir) => within(target, dir))
  if (base === undefined) {
    throw new Error(`${target} is in no folder Seti made`)
  }
  let at = base
  for (const part of path
    .relative(base, target)
    .split(path.sep)
    .filter((each) => each !== '')) {
    at = path.join(at, part)
    const own = ownLinks.get(at)
    if (lstat(at)?.isSymbolicLink() === true && (own === undefined || fs.readlinkSync(at) !== own)) {
      throw new Error(`${at} is a link`)
    }
  }
}

/** A pointer file and the folder below which it must lie with no link on its way. */
interface PinnedPlace {
  root: string
  work: { from: string; to: string } | null
  worktree?: { common: string } | null | undefined
}

/**
 * The folder a git pointer file of a move must lie in without a link: a moved worktree's
 * repository for its record, the agent's root while the file is in it, or the folder of the
 * older layout once the file is back there; null for a file in none of them.
 */
export function pointerBase(file: string, place: PinnedPlace): string | null {
  const common = place.worktree?.common
  if (common !== undefined && within(file, path.join(common, 'worktrees'))) {
    return common
  }
  if (within(file, place.root)) {
    return place.root
  }
  return place.work !== null && within(file, place.work.from) ? path.dirname(place.work.from) : null
}
