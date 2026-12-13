import fs from 'node:fs'
import path from 'node:path'
import type { Task } from '@seti/shared'
import { audit } from './audit.js'
import { SCRATCH_ROOT } from './config.js'
import { now } from './db.js'
import { owned, owners } from './folder-owners.js'
import { bornMs } from './folder-scans.js'
import { within } from './path-within.js'
import { folderClaims } from './store/folder-claims.js'

/** A folder is claimed only while this new, so a later visit never takes another's folder. */
export const CLAIM_WINDOW_MS = 60 * 60 * 1000
const SEEN_MAX = 5000

/** An agent's runtime process and every process below it, by pid. */
export interface AgentTree {
  taskId: string
  pids: readonly number[]
  /** Each pid's start time in clock ticks, as the walk saw it, to tell a reused pid apart. */
  starts?: readonly number[]
}

/** Where a process works and the arguments it was started with, read from /proc. */
export interface ProcessReader {
  cwd: (pid: number) => string | null
  args: (pid: number) => readonly string[]
}

const procReader: ProcessReader = {
  cwd: (pid) => {
    try {
      return fs.readlinkSync(`/proc/${String(pid)}/cwd`).replace(/ \(deleted\)$/, '')
    } catch {
      return null
    }
  },
  args: (pid) => {
    try {
      return fs
        .readFileSync(`/proc/${String(pid)}/cmdline`, 'utf8')
        .split('\0')
        .slice(1)
    } catch {
      return []
    }
  },
}

/** The folder directly in `root` that holds `target`, or null when it is the root or outside. */
function topIn(root: string, target: string): string | null {
  if (target === root || !within(target, root)) {
    return null
  }
  const [first = ''] = path.relative(root, target).split(path.sep)
  return first === '' || first.startsWith('.') ? null : path.join(root, first)
}

/** The folders of `root` a tree's processes work in or name in their arguments. */
function foldersTouched(pids: readonly number[], reader: ProcessReader, root: string): Set<string> {
  const found = new Set<string>()
  for (const pid of pids) {
    const cwd = reader.cwd(pid)
    if (cwd === null) {
      continue
    }
    const named = reader
      .args(pid)
      .filter((arg) => arg !== '' && !arg.startsWith('-') && !arg.includes('://') && !arg.includes('\n'))
      .map((arg) => path.resolve(cwd, arg))
    for (const target of [cwd, ...named]) {
      const top = topIn(root, target)
      if (top !== null) {
        found.add(top)
      }
    }
  }
  return found
}

const seen = new Set<string>()

/** The new folders each agent touched that may become its claim, not yet looked at. */
function candidates(trees: readonly AgentTree[], reader: ProcessReader, root: string, at: number) {
  const found: { taskId: string; dir: string; born: number }[] = []
  for (const tree of trees) {
    for (const dir of foldersTouched(tree.pids, reader, root)) {
      const born = bornMs(dir)
      const key = `${tree.taskId}\0${dir}\0${String(born)}`
      if (born !== null && at - born <= CLAIM_WINDOW_MS && !seen.has(key)) {
        found.push({ taskId: tree.taskId, dir, born })
        seen.add(key)
      }
    }
  }
  if (seen.size > SEEN_MAX) {
    seen.clear()
  }
  return found
}

/** A folder some agent was given to read, which its sandbox names without having made it. */
const readByAny = (dir: string, all: readonly Task[]) =>
  all.some((task) => task.read_dirs.some((read) => within(read, dir) || within(dir, read)))

/**
 * Records a folder in the work root as the agent's when its processes made it or work in it
 * within an hour of its birth, unless an agent owns it by name or use or was given it to read.
 */
export async function noteWorkFolders(
  trees: readonly AgentTree[],
  options: { at?: number; reader?: ProcessReader; root?: string } = {},
): Promise<void> {
  const at = options.at ?? Date.now()
  const found = candidates(trees, options.reader ?? procReader, options.root ?? SCRATCH_ROOT, at)
  if (found.length === 0) {
    return
  }
  const who = await owners()
  for (const { taskId, dir, born } of found) {
    const task = who.all.find((entry) => entry.id === taskId)
    if (
      task === undefined ||
      owned(dir, who) ||
      readByAny(dir, who.all) ||
      !(await folderClaims.add({ dir, task_id: taskId, born_ms: born }, now()))
    ) {
      continue
    }
    await audit.record({
      actor: 'system',
      kind: 'task.folder_claimed',
      subject_type: 'task',
      subject_id: taskId,
      summary: `Counted ${dir} as a folder agent "${task.title}" made`,
      detail: { title: task.title, dir },
    })
  }
}
