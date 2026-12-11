import fs from 'node:fs'
import path from 'node:path'
import { agentGitAcross } from './git.js'
import type { Pointer } from './root-move-git.js'
import { readPinned } from './root-move-pinned.js'
import type { Move } from './root-move-plan.js'

const GIT_TIMEOUT_MS = 60_000

/** One worktree as `git worktree list --porcelain` names it, and whether git lost its folder. */
interface WorktreeEntry {
  at: string
  lost: boolean
}

/** The worktrees a porcelain listing names, each with whether git calls it prunable. */
export function worktreeEntries(listing: string): WorktreeEntry[] {
  return listing.split('\n\n').flatMap((block) => {
    const lines = block.split('\n')
    const at = lines.find((line) => line.startsWith('worktree '))?.slice('worktree '.length)
    return at === undefined ? [] : [{ at, lost: lines.some((line) => line.startsWith('prunable')) }]
  })
}

/** The real path of a folder that exists; the path as given otherwise. */
export function realOr(target: string): string {
  try {
    return fs.realpathSync(target)
  } catch {
    return target
  }
}

/**
 * The pointer files of a worktree Seti made that moved, read before the jailed repair rewrites
 * them, for an undo: the repository's record of the worktree and the worktree's own `.git` file
 * at its new place, each read only as a plain file at its own path, with no link on its way.
 */
export function worktreePointers(worktree: { common: string; record: string }, work: Move, root: string): Pointer[] {
  const dotGit = path.join(work.to, '.git')
  return [
    { file: worktree.record, before: readPinned(worktree.record, worktree.common) },
    { file: dotGit, before: readPinned(dotGit, root) },
  ]
}

/**
 * Runs `git worktree repair` in the moved worktree in its jail, its repository's git folder
 * writable, then checks that git records the worktree at its new place and no longer at its old
 * one; throws naming what git got wrong.
 */
export async function repairWorktree(work: Move): Promise<void> {
  const mount = { write: true, folders: [work.to] }
  await agentGitAcross(GIT_TIMEOUT_MS, work.to, mount, 'worktree', 'repair')
  const listing = await agentGitAcross(
    GIT_TIMEOUT_MS,
    work.to,
    { write: false, folders: [work.to] },
    'worktree',
    'list',
    '--porcelain',
  )
  const entries = worktreeEntries(listing)
  const to = realOr(work.to)
  if (!entries.some((entry) => realOr(entry.at) === to && !entry.lost)) {
    throw new Error(`git does not find the worktree at ${work.to}`)
  }
  if (entries.some((entry) => entry.at === work.from)) {
    throw new Error(`git still records the worktree at ${work.from}`)
  }
}
