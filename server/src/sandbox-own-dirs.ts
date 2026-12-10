import fs from 'node:fs'
import path from 'node:path'
import { within } from './path-within.js'
import { homeInside, ownFolders } from './sandbox-home.js'
import type { Mount, SandboxLayout } from './sandbox-mounts.js'

/** Home entries that hold the agent's logins, memory or runtime state, never removed whole. */
const KEPT_HOME = ['.claude', '.claude.json', '.codex', '.gemini', '.agents', '.ssh', '.aws', '.config', '.pki']

/** What a sandbox holds of its own, read from the mounts it starts with. */
export interface SandboxDirs {
  /** The private home and /tmp as the agent sees them, each with the host folder behind it. */
  own: readonly { dest: string; src: string }[]
  /** Every later mount inside them: host folders, read-only extras and covers. */
  mounted: readonly string[]
  /** Home entries that hold logins, memory or runtime state. */
  kept: readonly string[]
}

/** The sandbox's own folders as `mounts` leave them; a later mount over one takes it away. */
export function sandboxDirs(
  mounts: readonly Mount[],
  layout: Pick<SandboxLayout, 'home' | 'taskDir' | 'rw'>,
): SandboxDirs {
  const own = ownFolders(layout)
  const sources = layout.rw === undefined ? own.map((entry) => entry.src) : [layout.rw]
  const last = Math.max(...sources.map((src) => mounts.findIndex((m) => 'src' in m && m.src === src)))
  const later = mounts.slice(last + 1).map((mount) => mount.dest)
  const kept = own.filter((entry) => !later.some((dest) => within(entry.dest, dest)))
  return {
    own: kept,
    mounted: later.filter((dest) => kept.some((entry) => within(dest, entry.dest))),
    kept: KEPT_HOME.map((name) => path.join(homeInside(layout), name)),
  }
}

/** True when a step of `target` below `root` is a symlink in the host folder behind it. */
function linked(target: string, root: { dest: string; src: string }): boolean {
  let at = root.src
  for (const step of path.relative(root.dest, target).split('/')) {
    at = path.join(at, step)
    const stat = fs.lstatSync(at, { throwIfNoEntry: false })
    if (stat === undefined) {
      return false
    }
    if (stat.isSymbolicLink()) {
      return true
    }
  }
  return false
}

/**
 * True when `target` lies strictly inside the sandbox's private home or /tmp, clear of every host
 * folder mounted there, of the kept home entries and of symlinks. A `glob` target is a prefix, so
 * any mount or kept entry it could match counts as hit.
 */
export function ownBySandbox(target: string, glob: boolean, dirs: SandboxDirs): boolean {
  const root = dirs.own.find((entry) => target.startsWith(`${entry.dest}/`))
  if (root === undefined) {
    return false
  }
  const hits = (entry: string) => within(target, entry) || (glob ? entry.startsWith(target) : within(entry, target))
  return !dirs.mounted.some(hits) && !dirs.kept.some(hits) && !linked(target, root)
}
