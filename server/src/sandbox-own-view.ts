import path from 'node:path'
import { beneath, withinFolder } from './path-within.js'
import type { Mount } from './sandbox-mounts.js'

/** What one command adds to its sandbox's mounts, in a mount namespace no other sandbox shares. */
export interface OwnView {
  /** Mounts in place of the sandbox's own at their destination, such as a home of the shell's own. */
  replace?: readonly Mount[] | undefined
  /** Mounts after the sandbox's own; one that would land in a folder the agent writes is left out. */
  mounts?: readonly Mount[] | undefined
  /** Shows what the sandbox mounts beneath `from` beneath `to` too, for a home that moved. */
  rehome?: { from: string; to: string } | undefined
}

/** The mount whose content a path shows: the last one at or above it. */
const covering = (mounts: readonly Mount[], dir: string) => mounts.findLast((mount) => withinFolder(dir, mount.dest))

/** What shows at `dir` is a writable bind the command did not bring, which the agent writes. */
const agentWrites = (mounts: readonly Mount[], own: ReadonlySet<Mount>, dir: string) => {
  const mount = covering(mounts, dir)
  return mount?.kind === 'bind' && !own.has(mount)
}

/**
 * Puts `mount` where the sandbox's mount at the same destination was, or else right before the
 * first mount beneath it, so what the sandbox mounts beneath still shows on top. Null when its
 * destination lies in a folder the agent writes, where the agent could move it away.
 */
function placed(mounts: readonly Mount[], own: ReadonlySet<Mount>, mount: Mount): Mount[] | null {
  const at = mounts.findIndex((other) => other.dest === mount.dest)
  const under = mounts.findIndex((other) => beneath(other.dest, mount.dest))
  const after = under === -1 ? mounts.length : under
  const before = at === -1 ? after : at
  if (agentWrites(mounts.slice(0, before), own, path.dirname(mount.dest))) {
    return null
  }
  const rest = mounts.slice(before).filter((other) => other.dest !== mount.dest)
  return [...mounts.slice(0, before), mount, ...rest]
}

/** The sandbox's mounts beneath `from`, beneath `to` as well, right after the mount at `to`. */
function rehomed(mounts: readonly Mount[], rehome: { from: string; to: string }): Mount[] {
  const { from, to } = rehome
  const home = mounts.findIndex((mount) => mount.dest === to)
  if (from === to || home === -1) {
    return [...mounts]
  }
  const copies = mounts
    .filter((mount) => beneath(mount.dest, from))
    .map((mount): Mount => ({ ...mount, dest: path.join(to, path.relative(from, mount.dest)) }))
  return [...mounts.slice(0, home + 1), ...copies, ...mounts.slice(home + 1)]
}

/** PATH with only absolute folders the agent does not write. */
const ownPath = (mounts: readonly Mount[], own: ReadonlySet<Mount>, value: string) =>
  value
    .split(':')
    .filter((dir) => path.isAbsolute(dir) && !agentWrites(mounts, own, dir))
    .join(':')

/**
 * The command's mounts and PATH: the sandbox's mounts with the replacements in place, none in a
 * folder the agent writes, and the extra mounts after them. With a replacement, PATH keeps only
 * absolute folders the agent does not write, so nothing the agent puts there runs in place of a
 * command the user types.
 */
export function ownView(
  base: readonly Mount[],
  view: OwnView,
  value: string | undefined,
): { mounts: Mount[]; path: string | undefined } {
  const own = new Set<Mount>()
  let mounts = [...base]
  for (const mount of view.replace ?? []) {
    const next = placed(mounts, own, mount)
    if (next !== null) {
      mounts = next
      own.add(mount)
    }
  }
  if (view.rehome !== undefined) {
    mounts = rehomed(mounts, view.rehome)
  }
  for (const mount of view.mounts ?? []) {
    if (!agentWrites(mounts, own, mount.dest)) {
      mounts.push(mount)
      own.add(mount)
    }
  }
  const placedAny = (view.replace ?? []).some((mount) => own.has(mount))
  return { mounts, path: placedAny && value !== undefined ? ownPath(mounts, own, value) : value }
}
