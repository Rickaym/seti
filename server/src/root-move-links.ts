import fs from 'node:fs'
import path from 'node:path'
import type { Task } from '@seti/shared'
import { audit } from './audit.js'
import { removeEmptyDir, removeLink, sandboxDirOf } from './owned-dirs.js'
import type { MovedFrom } from './sandbox-moved.js'
import { rootMoves } from './store/root-moves.js'

/**
 * Where a moved agent's working folder and workspace were, for the links its sandbox keeps at
 * those paths until it is archived, and the worktree Seti made that moved into `rw/work` with its
 * repository, whose git the sandbox still honours; undefined for any other agent.
 */
export async function movedFromOf(task: Pick<Task, 'id' | 'root'>): Promise<MovedFrom | undefined> {
  const row = await rootMoves.get(task.id)
  if (task.root === null || row?.state !== 'moved' || row.links.length === 0) {
    return undefined
  }
  const from = (target: string) => row.links.find((link) => link.target === target)?.path ?? null
  const work = row.record?.work ?? null
  const worktree = row.record?.worktree ?? null
  const moved = work !== null && worktree !== null ? { worktree: { dir: work.to, common: worktree.common } } : {}
  const workTo = work?.to ?? path.join(task.root, 'rw', 'work')
  return { work: from(workTo), workTo, workspace: from(path.join(task.root, 'files')), ...moved }
}

const isEmptyDir = async (dir: string) =>
  fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory() === true && (await fs.promises.readdir(dir)).length === 0

/**
 * Removes the symlinks a move left at a moved agent's old paths, as its archive or delete does,
 * and the old sandbox folder that held some of them once it is empty. A link that no longer
 * points where the move left it stays, and the audit names it.
 */
export async function removeRootLinks(task: Pick<Task, 'id' | 'title'>): Promise<void> {
  const row = await rootMoves.get(task.id)
  if (row?.state !== 'moved' || row.links.length === 0) {
    return
  }
  const kept = row.links.flatMap((link) => {
    const problem = removeLink(link.path, link.target)
    return problem === null ? [] : [problem]
  })
  const sandbox = sandboxDirOf(task.id)
  if (row.links.some((link) => path.dirname(link.path) === sandbox) && (await isEmptyDir(sandbox))) {
    removeEmptyDir(sandbox)
  }
  await rootMoves.linksRemoved(task.id)
  await audit.record({
    actor: 'system',
    kind: 'task.root_links_removed',
    subject_type: 'task',
    subject_id: task.id,
    summary: `Removed the links at the old folders of task "${task.title}"`,
    detail: { links: row.links.map((link) => link.path), kept },
  })
}
