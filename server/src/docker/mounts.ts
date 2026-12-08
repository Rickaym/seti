import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { DockerGrant } from '@seti/shared'
import { folderIndex, withinFolder } from '../path-within.js'
import { isSet, recordOf, refuse, refuseUnknown } from './refusal.js'

/** A bind from one of the agent's folders, as Seti mounts it: a subpath of the folder's volume. */
export interface RootVolume {
  name: string
  root: string
}

export interface MountPlan {
  binds: string[]
  mounts: Record<string, unknown>[]
  /** Named volumes the container uses, which must be the agent's own or new. */
  volumes: string[]
  /** The folder volumes Seti makes for its binds. */
  roots: RootVolume[]
}

const MOUNT_KEYS = new Set(['Type', 'Source', 'Target', 'ReadOnly', 'Consistency', 'BindOptions', 'VolumeOptions'])
const MOUNT_TYPES = new Set(['bind', 'volume', 'tmpfs'])
const BIND_OPTIONS = new Set(['ro', 'rw', 'nocopy', 'consistent', 'cached', 'delegated', 'rprivate', 'private'])
const VOLUME_NAME = /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/

/** The volume through which containers see one of the agent's folders. */
export const rootVolumeName = (taskId: string, root: string) =>
  `seti-${taskId.slice(0, 8)}-folder-${createHash('sha256').update(root).digest('hex').slice(0, 12)}`

/** The folder a host path lies in, or a refusal that says why containers may not see it. */
function rootOf(source: string, grant: DockerGrant): string {
  if (!path.isAbsolute(source)) {
    return refuse(`the bind source ${source}; give an absolute path in this agent's folders`)
  }
  const resolved = path.resolve(source)
  if (grant.hidden.some((secret) => withinFolder(resolved, secret))) {
    return refuse(`a bind of ${resolved}: it is hidden from this agent`)
  }
  const root = grant.roots
    .filter((candidate) => withinFolder(resolved, candidate))
    .sort((a, b) => b.length - a.length)[0]
  if (root === undefined) {
    const where = grant.roots.length === 0 ? 'this agent has no folder Seti can bind' : grant.roots.join(', ')
    return refuse(`a bind of ${resolved}; binds come only from this agent's folders (${where})`)
  }
  return root
}

/** Mounts that cover hidden paths a bind would show, so a container sees an empty file or folder. */
function covers(source: string, target: string, grant: DockerGrant): Record<string, unknown>[] {
  const shown = folderIndex([source])
  return grant.hidden
    .filter((secret) => shown.beneath(secret))
    .flatMap((secret): Record<string, unknown>[] => {
      const stat = fs.statSync(secret, { throwIfNoEntry: false })
      const at = path.posix.join(target, path.relative(source, secret))
      if (stat === undefined) {
        return []
      }
      return stat.isDirectory()
        ? [{ Type: 'tmpfs', Target: at, TmpfsOptions: { SizeBytes: 4096 } }]
        : [{ Type: 'bind', Source: '/dev/null', Target: at, ReadOnly: true }]
    })
}

/**
 * One bind as Seti mounts it: read-only, through the folder's volume with the rest as a subpath,
 * which the daemon resolves without following a link out of the folder.
 */
function bindMount(taskId: string, source: string, target: string, grant: DockerGrant) {
  const root = rootOf(source, grant)
  const subpath = path.relative(root, path.resolve(source))
  const name = rootVolumeName(taskId, root)
  const mount = {
    Type: 'volume',
    Source: name,
    Target: target,
    ReadOnly: true,
    VolumeOptions: { NoCopy: true, ...(subpath === '' ? {} : { Subpath: subpath }) },
  }
  return { root: { name, root }, mounts: [mount, ...covers(path.resolve(source), target, grant)] }
}

function checkTarget(target: unknown): string {
  if (typeof target !== 'string' || !target.startsWith('/')) {
    return refuse(`a mount without an absolute target in the container`)
  }
  return target
}

function volumeName(name: unknown): string {
  if (typeof name !== 'string' || !VOLUME_NAME.test(name)) {
    return refuse(`the volume name ${String(name)}`)
  }
  return name
}

function checkMountOptions(entry: Record<string, unknown>): void {
  refuseUnknown(entry, MOUNT_KEYS, 'Mounts[]')
  const bind = recordOf(entry.BindOptions)
  if (isSet(bind.Propagation) && !['private', 'rprivate'].includes(String(bind.Propagation))) {
    refuse(`bind propagation ${String(bind.Propagation)}`)
  }
  refuseUnknown(bind, new Set(['Propagation', 'NonRecursive', 'ReadOnlyNonRecursive']), 'Mounts[].BindOptions')
  const volume = recordOf(entry.VolumeOptions)
  refuseUnknown(volume, new Set(['NoCopy', 'Labels', 'Subpath']), 'Mounts[].VolumeOptions')
}

/** Plans one entry of `HostConfig.Mounts`. */
function planMount(taskId: string, raw: unknown, grant: DockerGrant, plan: MountPlan): void {
  const entry = recordOf(raw)
  const type = String(entry.Type)
  if (!MOUNT_TYPES.has(type)) {
    refuse(`mounts of type ${type}`)
  }
  checkMountOptions(entry)
  const target = checkTarget(entry.Target)
  if (type === 'tmpfs') {
    plan.mounts.push(entry)
    return
  }
  if (type === 'volume') {
    if (isSet(entry.Source)) {
      plan.volumes.push(volumeName(entry.Source))
    }
    plan.mounts.push(entry)
    return
  }
  const bound = bindMount(taskId, String(entry.Source), target, grant)
  plan.roots.push(bound.root)
  plan.mounts.push(...bound.mounts)
}

/** Plans one entry of `HostConfig.Binds`: `source:target[:options]`, a host path or a volume. */
function planBind(taskId: string, raw: unknown, grant: DockerGrant, plan: MountPlan): void {
  const parts = String(raw).split(':')
  const [source = '', target, options = ''] = parts
  if (parts.length > 3 || target === undefined) {
    refuse(`the bind ${String(raw)}`)
  }
  checkTarget(target)
  const flags = options === '' ? [] : options.split(',')
  const unknown = flags.find((flag) => !BIND_OPTIONS.has(flag))
  if (unknown !== undefined) {
    refuse(`the bind option ${unknown}`)
  }
  if (!source.startsWith('/')) {
    plan.volumes.push(volumeName(source))
    plan.binds.push(String(raw))
    return
  }
  const bound = bindMount(taskId, source, String(target), grant)
  plan.roots.push(bound.root)
  plan.mounts.push(...bound.mounts)
}

/**
 * What a container's binds and mounts become: host paths only from the agent's folders, each
 * read-only through a folder volume; named volumes and tmpfs as asked.
 */
export function planMounts(taskId: string, hostConfig: Record<string, unknown>, grant: DockerGrant): MountPlan {
  const plan: MountPlan = { binds: [], mounts: [], volumes: [], roots: [] }
  for (const bind of Array.isArray(hostConfig.Binds) ? hostConfig.Binds : []) {
    planBind(taskId, bind, grant, plan)
  }
  for (const mount of Array.isArray(hostConfig.Mounts) ? hostConfig.Mounts : []) {
    planMount(taskId, mount, grant, plan)
  }
  return plan
}
