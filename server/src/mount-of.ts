import fs from 'node:fs'
import { withinFolder } from './path-within.js'

/** One mount as the kernel lists it: its id and the folder it is mounted on. */
export interface MountPoint {
  id: string
  at: string
}

const MOUNTINFO = '/proc/self/mountinfo'

/** The octal escapes mountinfo writes for a space, tab, newline or backslash in a path. */
const unescaped = (field: string) =>
  field.replace(/\\([0-7]{3})/g, (_, code: string) => String.fromCharCode(Number.parseInt(code, 8)))

/** The mounts in the text of a mountinfo file, in the order the kernel lists them. */
export function parseMountinfo(text: string): MountPoint[] {
  return text.split('\n').flatMap((line) => {
    const [id = '', , , , at] = line.split(' ')
    return id === '' || at === undefined ? [] : [{ id, at: unescaped(at) }]
  })
}

/** The mount a real path lies on: the deepest mount point above it, the later one of equals. */
export function mountIdOf(real: string, mounts: readonly MountPoint[]): string | null {
  let best: MountPoint | null = null
  for (const mount of mounts) {
    if (withinFolder(real, mount.at) && (best === null || mount.at.length >= best.at.length)) {
      best = mount
    }
  }
  return best?.id ?? null
}

/** The mounts of this process's view, or null where there is no mountinfo. */
export function readMounts(): MountPoint[] | null {
  try {
    return parseMountinfo(fs.readFileSync(MOUNTINFO, 'utf8'))
  } catch {
    return null
  }
}

/**
 * Whether a rename can carry `from` to `to`: both on one mount, since rename(2) fails across two
 * mounts even of one filesystem. Without mountinfo the filesystems' device numbers decide.
 */
export function sameMount(from: string, to: string, mounts: readonly MountPoint[] | null = readMounts()): boolean {
  const a = fs.realpathSync(from)
  const b = fs.realpathSync(to)
  if (mounts === null) {
    return fs.statSync(a).dev === fs.statSync(b).dev
  }
  const id = mountIdOf(a, mounts)
  return id !== null && id === mountIdOf(b, mounts)
}
