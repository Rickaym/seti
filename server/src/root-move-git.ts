import fs from 'node:fs'
import path from 'node:path'
import { REBUILDABLE_DIRS, REBUILDABLE_IF_IGNORED } from '@seti/shared'
import { agentGitAcross } from './git.js'
import { within } from './path-within.js'
import { pointerBase, readPinned, writePinned } from './root-move-pinned.js'
import type { Move } from './root-move-plan.js'

/** How deep below the working folder main checkouts are looked for. */
const DEPTH_MAX = 4
/** Folders looked into before the look gives up and the move is refused. */
const FOLDERS_MAX = 20_000
const GIT_TIMEOUT_MS = 60_000

const SKIPPED = new Set<string>(['.git', ...REBUILDABLE_DIRS, ...REBUILDABLE_IF_IGNORED])

const lstat = (target: string) => fs.lstatSync(target, { throwIfNoEntry: false })

const isMain = (dir: string) => lstat(path.join(dir, '.git'))?.isDirectory() === true

/** The folders directly in `dir` that may hold checkouts: real folders with no rebuildable name. */
async function subfolders(dir: string): Promise<string[]> {
  const entries = await fs.promises.readdir(dir, { withFileTypes: true })
  return entries
    .filter((entry) => entry.isDirectory() && !SKIPPED.has(entry.name))
    .map((entry) => path.join(dir, entry.name))
}

/**
 * The main checkouts, each with its own `.git` folder, in a folder and below it, never through a
 * symlink and not inside a checkout; null when there are too many folders to look through.
 */
export async function mainCheckouts(top: string): Promise<string[] | null> {
  const found: string[] = []
  const queue = [{ dir: top, depth: 0 }]
  for (const { dir, depth } of queue) {
    if (queue.length > FOLDERS_MAX) {
      return null
    }
    if (isMain(dir)) {
      found.push(dir)
    } else if (depth < DEPTH_MAX) {
      queue.push(...(await subfolders(dir)).map((sub) => ({ dir: sub, depth: depth + 1 })))
    }
  }
  return found
}

/** A file git keeps a checkout's absolute path in, and what it held before the move. */
export interface Pointer {
  file: string
  before: string
}

/** The absolute path a pointer file names: a worktree's `.git` file or a `gitdir` record. */
function namedPath(text: string): string | null {
  const named = text.trim().replace(/^gitdir: /, '')
  return path.isAbsolute(named) ? named : null
}

/** Where a path of the old working folder lies now; a path elsewhere stays as it is. */
const movedPath = (named: string, move: Move) =>
  within(named, move.from) ? path.join(move.to, path.relative(move.from, named)) : named

/** Whether a file's real path lies in the folder, so no link an agent planted leads elsewhere. */
function realWithin(file: string, folder: string): boolean {
  try {
    return within(fs.realpathSync(file), fs.realpathSync(folder))
  } catch {
    return false
  }
}

/** The worktree records of a main checkout, and the `.git` files of its worktrees moved with it. */
async function pointersOf(main: string, move: Move): Promise<string[]> {
  const admin = path.join(main, '.git', 'worktrees')
  const records = lstat(admin)?.isDirectory() === true ? await fs.promises.readdir(admin) : []
  return records.flatMap((name) => {
    const record = path.join(admin, name, 'gitdir')
    if (lstat(record)?.isFile() !== true) {
      return []
    }
    if (!realWithin(record, move.to)) {
      return []
    }
    const named = namedPath(fs.readFileSync(record, 'utf8'))
    const dotGit = named === null ? null : movedPath(named, move)
    const moved = dotGit !== null && lstat(dotGit)?.isFile() === true && realWithin(dotGit, move.to)
    return moved ? [record, dotGit] : [record]
  })
}

/**
 * Every pointer file of the checkouts in the moved working folder, read before the move changes
 * them, so that undoing the move writes each back as it was; each must be a plain file in the
 * root.
 */
export async function readPointers(mains: readonly string[], move: Move, root: string): Promise<Pointer[]> {
  const files = [...new Set((await Promise.all(mains.map(async (main) => pointersOf(main, move)))).flat())]
  return files.map((file) => ({ file, before: readPinned(file, root) }))
}

/** Points each file that named a path in the old working folder at that path's new place. */
export function rewritePointers(pointers: readonly Pointer[], move: Move, root: string): void {
  for (const { file, before } of pointers) {
    const named = namedPath(before)
    if (named !== null && within(named, move.from)) {
      writePinned(file, root, before.replace(named, movedPath(named, move)))
    }
  }
}

/** Where the git pointer files of one move lie: its root, working folder and worktree. */
export type PointerPlace = Parameters<typeof pointerBase>[1]

function baseOf(file: string, place: PointerPlace): string {
  const base = pointerBase(file, place)
  if (base === null) {
    throw new Error(`${file} is in no folder of the move`)
  }
  return base
}

/** Reads one pointer file of a move only as a plain file in the folder it belongs to. */
export const readPointer = (file: string, place: PointerPlace): string => readPinned(file, baseOf(file, place))

/**
 * Writes one pointer file back as it was, when it changed, only as a plain file in the folder
 * it belongs to; throws when it is not one.
 */
function restorePointer(file: string, before: string, place: PointerPlace): void {
  const base = baseOf(file, place)
  if (readPinned(file, base) !== before) {
    writePinned(file, base, before)
  }
}

/** Writes every pointer file back as it was before the move, each tried; those it could not. */
export function restorePointers(pointers: readonly Pointer[], place: PointerPlace): string[] {
  return pointers.flatMap(({ file, before }) => {
    try {
      restorePointer(file, before, place)
      return []
    } catch {
      return [file]
    }
  })
}

/** The worktrees of a main checkout in `work` that git says lost their folder. */
function lostWorktrees(listing: string, work: string): string[] {
  return listing.split('\n\n').flatMap((block) => {
    const lines = block.split('\n')
    const at = lines.find((line) => line.startsWith('worktree '))?.slice('worktree '.length)
    const lost = lines.some((line) => line.startsWith('prunable'))
    return at !== undefined && within(at, work) && lost ? [at] : []
  })
}

const listWorktrees = async (main: string, work: string) =>
  agentGitAcross(GIT_TIMEOUT_MS, main, { write: false, folders: [work] }, 'worktree', 'list', '--porcelain')

/** The worktrees in `work` of a checkout that git already finds lost; read before a move. */
export async function lostIn(main: string, work: string): Promise<string[]> {
  return lostWorktrees(await listWorktrees(main, work), work)
}

/**
 * Runs `git worktree repair` in each main checkout in its jail, with the whole working folder
 * mounted, then checks that git finds every worktree in it but those it had lost before the move
 * (`already`, at their new paths); throws naming the first it lost. It never prunes.
 */
export async function repairCheckouts(
  mains: readonly string[],
  work: string,
  already: ReadonlySet<string>,
): Promise<void> {
  for (const main of mains) {
    await agentGitAcross(GIT_TIMEOUT_MS, main, { write: true, folders: [work] }, 'worktree', 'repair')
    const lost = lostWorktrees(await listWorktrees(main, work), work).filter((at) => !already.has(at))
    if (lost.length > 0) {
      throw new Error(`git lost the worktree ${lost.join(', ')} of ${main}`)
    }
  }
}
