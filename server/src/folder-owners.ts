import fs from 'node:fs'
import path from 'node:path'
import type { Task } from '@seti/shared'
import { AGENTS_ROOT } from './config.js'
import { tasks } from './db.js'
import { usedDirs } from './owned-dirs.js'
import { within } from './path-within.js'
import { taskLocation } from './store/task-location.js'

/** A worktree name `<repo>-<id8>` or `<repo>-<id8>-<n>`, or a scratch name `<slug>-<id8>`. */
const TASK_SUFFIX = /-([0-9a-f]{8})(?:-\d+)?$/

function realOrSelf(target: string): string {
  try {
    return fs.realpathSync(target)
  } catch {
    return target
  }
}

/** Every agent, live or archived, with the folders each uses and the ids folder names carry. */
export interface Owners {
  all: Task[]
  used: string[]
  ids: Set<string>
  shortIds: Set<string>
}

/** The agents and their folders; `claimed` adds folders an agent owns by its claim. */
export async function owners(claimed: readonly string[] = []): Promise<Owners> {
  const all = await tasks.listAll()
  const used = [...all.flatMap(usedDirs), ...(await taskLocation.allWorktreeDirs()), ...claimed]
  return {
    all,
    used: [...used, ...used.map(realOrSelf)],
    ids: new Set(all.map((task) => task.id)),
    shortIds: new Set(all.map((task) => task.id.slice(0, 8))),
  }
}

/**
 * Whether an agent, live or archived, is named in the folder, uses it or works inside it. In the
 * agents root a folder is owned only by the agent whose id it is named.
 */
export function owned(dir: string, who: Owners): boolean {
  const name = path.basename(dir)
  if (path.dirname(dir) === AGENTS_ROOT) {
    return who.ids.has(name)
  }
  const short = TASK_SUFFIX.exec(name)?.[1]
  const real = realOrSelf(dir)
  return (
    who.ids.has(name) ||
    (short !== undefined && who.shortIds.has(short)) ||
    who.used.some((p) => within(p, dir) || within(p, real))
  )
}
