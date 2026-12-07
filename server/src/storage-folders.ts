import fs from 'node:fs'
import path from 'node:path'
import type { StorageFolderKind, Task } from '@seti/shared'
import { ARCHIVE_ROOT, WORKTREE_ROOT } from './config.js'
import { sandboxDirOf, scratchDirOf, usedDirs, type NestedIn } from './owned-dirs.js'
import { within } from './path-within.js'
import { taskLocation } from './store/task-location.js'
import { clonesOf } from './work-clones.js'
import { workspaceDir } from './workspace/dir.js'

/** One folder of an agent on disk; `owned` names where Clean may work for the folders Seti made. */
export interface AgentFolder {
  kind: StorageFolderKind
  path: string
  owned: NestedIn | null
}

const isDir = (dir: string) => fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory() === true

/** What a caller read for every agent at once: worktree folders and claimed clones. */
export interface KnownFolders {
  worktrees: readonly string[]
  clones: readonly string[]
}

/** The folders Seti made or claimed for the agent, and its archive. */
async function ownedFolders(task: Task, known?: KnownFolders): Promise<AgentFolder[]> {
  const scratch = scratchDirOf(task)
  const worktrees = (
    known?.worktrees ?? (await taskLocation.worktrees(task.id)).map((worktree) => worktree.dir)
  ).filter((dir) => path.dirname(dir) === WORKTREE_ROOT)
  const clones = known?.clones ?? (await clonesOf(task.id))
  const sandbox = sandboxDirOf(task.id)
  const workspace = workspaceDir(task.id)
  return [
    ...(scratch === null
      ? []
      : [{ kind: 'scratch', path: scratch, owned: { base: scratch, root: 'scratch' } } as const]),
    ...clones.map((dir) => ({ kind: 'clone', path: dir, owned: { base: dir, root: 'scratch' } }) as const),
    ...worktrees.map((dir) => ({ kind: 'worktree', path: dir, owned: { base: dir, root: 'worktrees' } }) as const),
    { kind: 'workspace', path: workspace, owned: { base: workspace, root: 'workspace' } },
    { kind: 'sandbox', path: sandbox, owned: { base: sandbox, root: 'sandbox' } },
    { kind: 'archive', path: path.join(ARCHIVE_ROOT, task.id), owned: null },
  ]
}

/**
 * Every folder of the agent that exists: those Seti made or claimed for it, and the checkouts and
 * folders it was given, which Clean never touches. A folder inside another of them is counted
 * there. `known` saves queries when the caller read every agent's folders at once.
 */
export async function agentFolders(task: Task, known?: KnownFolders): Promise<AgentFolder[]> {
  const owned = (await ownedFolders(task, known)).filter((folder) => isDir(folder.path))
  const given = [...new Set(usedDirs(task))]
    .filter((dir) => isDir(dir) && !owned.some((folder) => within(dir, folder.path)))
    .map((dir): AgentFolder => ({ kind: 'checkout', path: dir, owned: null }))
  const all = [...owned, ...given]
  return all.filter(
    (folder) => !all.some((other) => other !== folder && other.path !== folder.path && within(folder.path, other.path)),
  )
}
