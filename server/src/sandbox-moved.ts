import fs from 'node:fs'
import path from 'node:path'
import { withinFolder } from './path-within.js'
import type { Mount } from './sandbox-mounts.js'

/** Where a moved agent's folders were before its move, which its own files may still name. */
export interface MovedFrom {
  /** Its old working folder, now `rw/work`; null when it kept its working directory. */
  work: string | null
  /** Where the old working folder is now: `rw/work`, or a folder in it for a moved worktree. */
  workTo?: string
  /** Its old workspace, now `files`. */
  workspace: string | null
  /** A worktree Seti made that moved into `rw/work`, and the repository's shared git folder. */
  worktree?: { dir: string; common: string }
}

/**
 * Whether `dir` lies in the worktree Seti made that moved into the agent's root and its
 * repository is the one the move recorded: its `.git` pointer is honoured as in Seti's worktree
 * folder, but only toward that repository, since the agent can rewrite the pointer in `rw/`.
 */
export function inMovedWorktree(dir: string, common: string, movedFrom: MovedFrom | undefined): boolean {
  const worktree = movedFrom?.worktree
  return worktree !== undefined && withinFolder(dir, worktree.dir) && common === worktree.common
}

/** How deep below the old home a folder of Seti's own mounts is looked past. */
const DEPTH_MAX = 4

/**
 * Links at the old home path to the entries of the agent's home that the sandbox does not mount
 * from the host: an entry where the sandbox mounts something of its own (a toolchain, a PATH
 * folder, ssh files) stays the host's, as it was in the old sandbox, and a folder holding such a
 * mount is looked into. Links are not mounts: a path through one is in the `rw/` mount, so hard
 * links and renames between it and the working folder keep working.
 */
function homeLinks(oldHome: string, newHome: string, reserved: readonly string[], depth = 0): Mount[] {
  const stat = fs.lstatSync(newHome, { throwIfNoEntry: false })
  if (stat?.isDirectory() !== true || depth > DEPTH_MAX) {
    return []
  }
  return fs.readdirSync(newHome).flatMap((name): Mount[] => {
    const dest = path.join(oldHome, name)
    const target = path.join(newHome, name)
    if (reserved.includes(dest)) {
      return []
    }
    if (reserved.some((each) => withinFolder(each, dest))) {
      return homeLinks(dest, target, reserved, depth + 1)
    }
    return [{ kind: 'symlink', target, dest }]
  })
}

/**
 * What a moved agent's sandbox adds so the old absolute paths in its files resolve: a link at its
 * old working folder to `rw/work`, at its old workspace to `files`, and at the old home path (the
 * user's home, where the old sandbox showed the agent's home) to each entry of `rw/home`. `$HOME`
 * stays at `rw/home`, so caches keep sharing the working folder's mount. `mounted` are the
 * sandbox's own mount points, which the links leave as they are; `sandboxMounts` then drops any
 * link at or above a mount it adds later, such as the program a turn starts.
 */
export function movedLinks(
  layout: { home: string; rw: string; workspace: string | null; movedFrom: MovedFrom },
  mounted: readonly string[],
): Mount[] {
  const { home, rw, movedFrom } = layout
  const own: Mount[] = [
    ...(movedFrom.work === null
      ? []
      : [{ kind: 'symlink', target: movedFrom.workTo ?? path.join(rw, 'work'), dest: movedFrom.work } as const]),
    ...(movedFrom.workspace === null || layout.workspace === null
      ? []
      : [{ kind: 'symlink', target: layout.workspace, dest: movedFrom.workspace } as const]),
  ]
  const reserved = [...mounted, ...own.map((mount) => mount.dest), path.join(home, '.ssh')].filter(
    (dest) => dest !== home && withinFolder(dest, home),
  )
  return [...own, ...homeLinks(home, path.join(rw, 'home'), reserved)]
}
