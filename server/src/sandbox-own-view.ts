import { beneath, withinFolder } from './path-within.js'
import type { Mount } from './sandbox-mounts.js'

/** What one command adds to its sandbox's mounts, in a mount namespace no other sandbox shares. */
export interface OwnView {
  /** Mounts in place of the sandbox's own at their destination, such as a home of the shell's own. */
  replace?: readonly Mount[] | undefined
  /** Mounts after the sandbox's own; one that would land in a folder the agent writes is left out. */
  mounts?: readonly Mount[] | undefined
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
 * first mount beneath it, so what the sandbox mounts beneath still shows on top.
 */
function placed(mounts: readonly Mount[], mount: Mount): Mount[] {
  const at = mounts.findIndex((other) => other.dest === mount.dest)
  if (at !== -1) {
    return [...mounts.slice(0, at), mount, ...mounts.slice(at + 1).filter((other) => other.dest !== mount.dest)]
  }
  const under = mounts.findIndex((other) => beneath(other.dest, mount.dest))
  const before = under === -1 ? mounts.length : under
  return [...mounts.slice(0, before), mount, ...mounts.slice(before)]
}

/**
 * The command's mounts and PATH: the sandbox's mounts with the replacements in place and the
 * extra mounts after them. With a replacement, PATH keeps no folder the agent writes, so nothing
 * the agent puts there runs in place of a command the user types.
 */
export function ownView(
  base: readonly Mount[],
  view: OwnView,
  path: string | undefined,
): { mounts: Mount[]; path: string | undefined } {
  const replace = view.replace ?? []
  const own = new Set<Mount>(replace)
  const mounts = replace.reduce(placed, [...base])
  for (const mount of view.mounts ?? []) {
    if (!agentWrites(mounts, own, mount.dest)) {
      mounts.push(mount)
      own.add(mount)
    }
  }
  if (replace.length === 0 || path === undefined) {
    return { mounts, path }
  }
  const kept = path.split(':').filter((dir) => dir !== '' && !agentWrites(mounts, own, dir))
  return { mounts, path: kept.join(':') }
}
