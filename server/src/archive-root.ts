import fs from 'node:fs'
import path from 'node:path'
import type { ArchivedFolder, Task } from '@seti/shared'
import { agentPaths, workFolderOf } from './agent-paths.js'
import { createAgentRoot, rootEntriesProblem } from './agent-root.js'
import { busyReason } from './busy-dirs.js'
import { AGENTS_ROOT } from './config.js'
import { dropOwnedDir } from './drop-owned-dir.js'
import { removalRefusal, removeOwnedDir } from './owned-dirs.js'
import { within } from './path-within.js'
import { releaseWorkspace } from './workspace/dir.js'

type Rooted = Task & { root: string }

/** Whether the task keeps everything in one root, which archive and delete act on whole. */
export const isRooted = (task: Task): task is Rooted => task.root !== null

/** Why a rooted agent's root must stay as it is, or null when it may be packed and removed. */
export async function rootBlocker(task: Rooted, others: readonly Task[]): Promise<string | null> {
  return removalRefusal(task.root, 'agents', others) ?? rootEntriesProblem(task) ?? (await busyReason(task.root))
}

/** Removes a rooted agent's whole root, its workspace released first; else why it stayed. */
export async function removeRoot(task: Rooted, others: readonly Task[]): Promise<string | null> {
  if (!fs.existsSync(task.root)) {
    return null
  }
  await releaseWorkspace(task.id)
  return removeOwnedDir(task.root, 'agents', others)
}

/** The folder a rooted agent's bundle holds under a top-level name, or null for another name. */
export function rootFolderNamed(task: Rooted, name: string): ArchivedFolder | null {
  const work = workFolderOf(task)
  const { files } = agentPaths(task)
  if (work !== null && name === path.basename(work)) {
    return { kind: 'scratch', dir: work, bytes: null }
  }
  return name === path.basename(files) ? { kind: 'workspace', dir: files, bytes: null } : null
}

/** The root a bundled folder came from, when it came from one. */
export function rootOfFolder(dir: string): string | null {
  if (!within(dir, AGENTS_ROOT) || dir === AGENTS_ROOT) {
    return null
  }
  const [id = ''] = path.relative(AGENTS_ROOT, dir).split(path.sep)
  return path.join(AGENTS_ROOT, id)
}

/** Whether a folder of a root is free to unpack into: missing, or an empty folder. */
export async function freeInRoot(dir: string): Promise<boolean> {
  const stat = fs.lstatSync(dir, { throwIfNoEntry: false })
  return stat === undefined || (stat.isDirectory() && (await fs.promises.readdir(dir)).length === 0)
}

/**
 * Makes the root a restored agent's folders unpack into, when it is gone; answers whether this
 * restore made it, so a failed restore removes only what it made.
 */
export function rootForRestore(taskId: string, root: string): boolean {
  if (fs.existsSync(root)) {
    return false
  }
  createAgentRoot(taskId)
  return true
}

/** Removes a root a failed restore made. */
export async function undoRoot(root: string): Promise<void> {
  await dropOwnedDir(root, 'agents')
}
