import fs from 'node:fs'
import path from 'node:path'
import type { Task } from '@seti/shared'
import { SCRATCH_ROOT, WORKTREE_ROOT } from './config.js'
import { gitDirs } from './git-dirs.js'
import { beneath } from './path-within.js'
import { Lasting, requireFolder } from './root-move-folders.js'

/** What the move carries into `rw/work`, checked: a folder Seti made, or a worktree it made. */
export type WorkSource =
  | { shape: 'folder'; dir: string }
  | {
      shape: 'worktree'
      dir: string
      /** The repository's shared git folder, which stays where it is. */
      common: string
      /** The repository's record of where the worktree is, which the move points at its new place. */
      record: string
    }

const SCRATCH_NAME = /^[a-z0-9-]+$/

/** The first-level folder of `root` that holds `dir`, or null when `dir` is not below `root`. */
function topIn(dir: string, root: string): string | null {
  if (!beneath(dir, root)) {
    return null
  }
  const [first] = path.relative(root, dir).split(path.sep)
  return first === undefined || first === '' ? null : path.join(root, first)
}

/** The folder Seti made for the agent in the scratch root holding `dir` at any depth; else null. */
function scratchHolding(task: Pick<Task, 'id'>, dir: string): string | null {
  const top = topIn(dir, SCRATCH_ROOT)
  const suffix = `-${task.id.slice(0, 8)}`
  if (top === null) {
    return null
  }
  const name = path.basename(top)
  return SCRATCH_NAME.test(name) && name.endsWith(suffix) && name.length > suffix.length ? top : null
}

const real = (target: string) => fs.realpathSync(target)

/**
 * Refuses a worktree the rename would break: one with submodules, whose git folders and working
 * trees name each other by relative paths that a change of depth breaks and `git worktree repair`
 * does not mend, or one whose `.git` file names its git folder by a relative path.
 */
function linkedSafely(top: string, own: string): void {
  if (fs.lstatSync(path.join(own, 'modules'), { throwIfNoEntry: false }) !== undefined) {
    throw new Lasting(`${top} has submodules, which a move would break; it stays where it is`)
  }
  const dotGit = path.join(top, '.git')
  const text = fs.lstatSync(dotGit).isFile() ? fs.readFileSync(dotGit, 'utf8').trim() : ''
  const named = text.startsWith('gitdir: ') ? text.slice('gitdir: '.length) : ''
  if (!path.isAbsolute(named)) {
    throw new Lasting(`${dotGit} names its git folder by a relative path, which a move would break`)
  }
}

/**
 * The worktree Seti made that holds the working directory, with its repository's folders. The
 * repository's record must be a plain file at its own path and name the worktree, since a
 * sandboxed agent can write that repository's git folder and could plant a link there.
 */
function worktreeHolding(cwd: string): WorkSource | null {
  const top = topIn(cwd, WORKTREE_ROOT)
  if (top === null) {
    return null
  }
  requireFolder(top)
  const git = gitDirs(top)
  if (git?.linked !== true) {
    throw new Lasting(`${top} is not a git worktree its repository records`)
  }
  const record = path.join(git.own, 'gitdir')
  const expected = path.join(real(git.common), 'worktrees', path.basename(git.own), 'gitdir')
  const stat = fs.lstatSync(record, { throwIfNoEntry: false })
  if (stat?.isFile() !== true || real(record) !== expected) {
    throw new Lasting(`${record} is not a plain file in ${path.join(git.common, 'worktrees')}`)
  }
  if (!path.isAbsolute(fs.readFileSync(record, 'utf8').trim())) {
    throw new Lasting(`${record} names the worktree by a relative path, which a move would break`)
  }
  linkedSafely(top, git.own)
  return { shape: 'worktree', dir: top, common: git.common, record }
}

/**
 * What the agent's move carries into `rw/work`: the folder Seti made for it in the scratch root
 * when its working directory lies in it, else the worktree Seti made that holds its working
 * directory, else that folder when only an extra folder lies in it; null when it has neither.
 * Throws a lasting refusal for a folder that cannot be renamed or a worktree it cannot repair.
 */
export function workSourceOf(task: Pick<Task, 'id' | 'cwd' | 'dirs' | 'read_dirs'>): WorkSource | null {
  const own = scratchHolding(task, task.cwd)
  if (own !== null) {
    return { shape: 'folder', dir: requireFolder(own) }
  }
  const worktree = worktreeHolding(task.cwd)
  if (worktree !== null) {
    return worktree
  }
  const extra = [...task.dirs, ...task.read_dirs].map((dir) => scratchHolding(task, dir)).find((dir) => dir !== null)
  return extra === undefined ? null : { shape: 'folder', dir: requireFolder(extra) }
}

/** Where the source goes in the root: a folder becomes `rw/work`, a worktree a folder in it. */
export function workPlace(source: WorkSource, rw: string): string {
  const work = path.join(rw, 'work')
  return source.shape === 'folder' ? work : path.join(work, path.basename(source.dir))
}
