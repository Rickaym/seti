import fs from 'node:fs'
import path from 'node:path'
import type { RootMoveStep } from '@seti/shared'
import { errorText } from './error-text.js'
import { makeOwnedDir, removeEmptyDir, sandboxDirOf } from './owned-dirs.js'
import { requireNoLinkBelow } from './root-move-pinned.js'

const lstat = (target: string) => fs.lstatSync(target, { throwIfNoEntry: false })

/**
 * Whether a folder the move made is one the agent fills as it runs: its home, its /tmp, its run
 * files and its ssh folder. Its first turn after the move writes there, so an undo carries it.
 */
export function carried(dir: string, root: string): boolean {
  const own = [
    path.join(root, 'rw', 'home'),
    path.join(root, 'rw', 'tmp'),
    path.join(root, 'run'),
    path.join(root, 'ssh'),
  ]
  return own.includes(dir)
}

/** A name in `dir` like `name` that nothing has yet. */
function freeName(dir: string, name: string): string {
  let at = path.join(dir, name)
  let n = 1
  while (lstat(at) !== undefined) {
    at = path.join(dir, `${name}-left-${String(n)}`)
    n += 1
  }
  return at
}

/**
 * Takes back a folder the move made for the agent's own state: removed when it is empty, else
 * renamed with what the agent wrote into it to the old sandbox folder, where the older layout
 * keeps that state, made when missing. Returns what puts it back.
 */
export async function carryBack(dir: string, root: string, taskId: string): Promise<() => void> {
  requireNoLinkBelow(dir, root)
  if ((await fs.promises.readdir(dir)).length === 0) {
    removeEmptyDir(dir)
    return () => {
      fs.mkdirSync(dir, { mode: 0o700 })
    }
  }
  const sandbox = sandboxDirOf(taskId)
  const made = lstat(sandbox) === undefined
  if (made) {
    makeOwnedDir('sandbox', taskId)
  } else if (lstat(sandbox)?.isDirectory() !== true) {
    throw new Error(`${sandbox} is not a folder`)
  }
  const to = freeName(sandbox, path.basename(dir))
  fs.renameSync(dir, to)
  return () => {
    fs.renameSync(to, dir)
    if (made) {
      removeEmptyDir(sandbox)
    }
  }
}

/** Why a rename back from the root could be led elsewhere by a link an agent left; null when not. */
export function renameLinkProblem(steps: readonly RootMoveStep[], root: string): string | null {
  const links = new Map(steps.flatMap((step) => (step.kind === 'link' ? [[step.path, step.target] as const] : [])))
  for (const step of steps) {
    if (step.kind !== 'rename') {
      continue
    }
    try {
      requireNoLinkBelow(step.to, root)
      requireNoLinkBelow(path.dirname(step.from), root, links)
    } catch (e) {
      return errorText(e)
    }
  }
  return null
}
