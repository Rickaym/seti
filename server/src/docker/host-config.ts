import type { DockerGrant } from '@seti/shared'
import { isSet, recordOf, refuse, refuseUnknown, stringsOf, textOf } from './refusal.js'

/** Capabilities Docker gives every container already, so adding one back widens nothing. */
const DEFAULT_CAPS = new Set([
  'CHOWN',
  'DAC_OVERRIDE',
  'FSETID',
  'FOWNER',
  'MKNOD',
  'NET_RAW',
  'SETGID',
  'SETUID',
  'SETFCAP',
  'SETPCAP',
  'NET_BIND_SERVICE',
  'SYS_CHROOT',
  'KILL',
  'AUDIT_WRITE',
])

/** Fields taken as they are: they act inside the container only. */
const PLAIN = [
  'AutoRemove',
  'CapDrop',
  'ConsoleSize',
  'ContainerIDFile',
  'CpuShares',
  'CpusetCpus',
  'CpusetMems',
  'Dns',
  'DnsOptions',
  'DnsSearch',
  'ExtraHosts',
  'GroupAdd',
  'Init',
  'LogConfig',
  'MemoryReservation',
  'MemorySwappiness',
  'NetworkMode',
  'OomScoreAdj',
  'PortBindings',
  'ReadonlyRootfs',
  'RestartPolicy',
  'ShmSize',
  'Tmpfs',
  'Ulimits',
  'Binds',
  'Mounts',
  'VolumesFrom',
  'Links',
  'IpcMode',
  'PidMode',
  'CapAdd',
  'SecurityOpt',
  'Runtime',
  'Memory',
  'MemorySwap',
  'NanoCpus',
  'PidsLimit',
  'BlkioWeight',
  'Isolation',
  'UTSMode',
  'UsernsMode',
  'CgroupnsMode',
  'Privileged',
  'PublishAllPorts',
  'VolumeDriver',
]
const KNOWN = new Set(PLAIN)

/** Log drivers that write on this machine only; the others send logs to an address. */
const LOG_DRIVERS = new Set(['', 'json-file', 'local', 'none'])
const SECURITY_OPTS = new Set(['no-new-privileges', 'no-new-privileges:true', 'no-new-privileges=true'])
const PIDS_MAX = 4096
const MIB = 1024 * 1024
const CPU_NANOS = 10_000_000

/** Fields that reach the host's devices or cgroups, refused whatever they hold. */
const DEVICE_FIELDS = ['Devices', 'DeviceRequests', 'DeviceCgroupRules', 'CgroupParent', 'Cgroup', 'Annotations']
const BLKIO_FIELDS = [
  'BlkioWeightDevice',
  'BlkioDeviceReadBps',
  'BlkioDeviceWriteBps',
  'BlkioDeviceReadIOps',
  'BlkioDeviceWriteIOps',
]
const CHECKED = new Set([...DEVICE_FIELDS, ...BLKIO_FIELDS, 'MaskedPaths', 'ReadonlyPaths', 'Sysctls'])
const RESOURCE_FIELDS = new Set(['CpuQuota', 'CpuPeriod', 'CpuRealtimePeriod', 'CpuRealtimeRuntime'])
const ZERO_FIELDS = new Set(['KernelMemory', 'KernelMemoryTCP', 'OomKillDisable', 'CpuCount', 'CpuPercent'])
const WINDOWS_FIELDS = new Set(['IOMaximumIOps', 'IOMaximumBandwidth'])

const hostMode = (field: string, value: unknown) => {
  if (value === 'host') {
    refuse(`${field} host: a container shares nothing of the host's namespaces`)
  }
}

function checkNamespaces(host: Record<string, unknown>): void {
  if (host.Privileged === true) {
    refuse('privileged containers')
  }
  for (const field of ['PidMode', 'IpcMode', 'UTSMode', 'UsernsMode', 'CgroupnsMode']) {
    hostMode(field, host[field])
  }
  for (const field of ['PidMode', 'IpcMode']) {
    if (textOf(host[field]).startsWith('container:')) {
      refuse(`${field} that joins another container`)
    }
  }
  const caps = stringsOf(host.CapAdd).map((cap) => cap.toUpperCase().replace(/^CAP_/, ''))
  const extra = caps.find((cap) => !DEFAULT_CAPS.has(cap))
  if (extra !== undefined) {
    refuse(`the capability ${extra}`)
  }
  const opt = stringsOf(host.SecurityOpt).find((entry) => !SECURITY_OPTS.has(entry))
  if (opt !== undefined) {
    refuse(`the security option ${opt}; only no-new-privileges`)
  }
  if (isSet(host.Runtime) && host.Runtime !== 'runc') {
    refuse(`the runtime ${String(host.Runtime)}`)
  }
  if (isSet(host.Isolation) && host.Isolation !== 'default') {
    refuse(`isolation ${String(host.Isolation)}`)
  }
}

function checkPlain(host: Record<string, unknown>): void {
  if (isSet(host.VolumeDriver) && host.VolumeDriver !== 'local') {
    refuse(`the volume driver ${String(host.VolumeDriver)}`)
  }
  const log = recordOf(host.LogConfig)
  if (!LOG_DRIVERS.has(textOf(log.Type))) {
    refuse(`the log driver ${String(log.Type)}, which sends logs off this machine`)
  }
  if (host.PublishAllPorts === true) {
    refuse('publishing every port; publish each port you need')
  }
  if (typeof host.OomScoreAdj === 'number' && host.OomScoreAdj < 0) {
    refuse('a negative OOM score adjustment')
  }
  if (stringsOf(host.Links).length > 0) {
    refuse('legacy links; put the containers on one network instead')
  }
}

/** Loopback for every published port: a container is reached from this machine only. */
function loopbackPorts(bindings: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [port, list] of Object.entries(recordOf(bindings))) {
    out[port] = (Array.isArray(list) ? list : []).map((raw) => {
      const binding = recordOf(raw)
      const ip = textOf(binding.HostIp)
      if (!['', '0.0.0.0', '::', '127.0.0.1'].includes(ip)) {
        refuse(`publishing on ${ip}; ports are published on 127.0.0.1 only`)
      }
      return { HostIp: '127.0.0.1', HostPort: textOf(binding.HostPort) }
    })
  }
  return out
}

const capped = (asked: unknown, cap: number | null): number | null => {
  const value = typeof asked === 'number' && asked > 0 ? asked : null
  if (cap === null) {
    return value
  }
  return value === null ? cap : Math.min(value, cap)
}

/** The agent's memory and CPU caps as each container's default and ceiling, and a pids cap. */
export function cappedResources(host: Record<string, unknown>, grant: Pick<DockerGrant, 'memory_mb' | 'cpu_percent'>) {
  if (isSet(host.CpuQuota) || isSet(host.CpuPeriod)) {
    refuse('CPU quota and period; use cpus, which Seti holds to the agent cap')
  }
  for (const field of [...RESOURCE_FIELDS, ...ZERO_FIELDS, ...WINDOWS_FIELDS]) {
    if (field !== 'OomKillDisable' && isSet(host[field])) {
      refuse(`HostConfig.${field}`)
    }
  }
  if (host.OomKillDisable === true) {
    refuse('turning the OOM killer off')
  }
  const memory = capped(host.Memory, grant.memory_mb === null ? null : grant.memory_mb * MIB)
  const nanos = capped(host.NanoCpus, grant.cpu_percent === null ? null : grant.cpu_percent * CPU_NANOS)
  const pids = typeof host.PidsLimit === 'number' && host.PidsLimit > 0 ? Math.min(host.PidsLimit, PIDS_MAX) : PIDS_MAX
  return {
    ...(memory === null ? {} : { Memory: memory, MemorySwap: memory }),
    ...(nanos === null ? {} : { NanoCpus: nanos }),
    PidsLimit: pids,
  }
}

/**
 * Checks a container's `HostConfig` and returns it as Seti forwards it: no privilege, host
 * namespace, device or log shipping, ports on loopback, no restart by the daemon, the agent's
 * caps. Mounts and networks are planned apart.
 */
export function checkHostConfig(raw: unknown, grant: DockerGrant): Record<string, unknown> {
  const host = recordOf(raw)
  refuseUnknown(
    host,
    new Set([...KNOWN, ...CHECKED, ...RESOURCE_FIELDS, ...ZERO_FIELDS, ...WINDOWS_FIELDS]),
    'HostConfig',
  )
  for (const field of [...DEVICE_FIELDS, ...BLKIO_FIELDS, 'Sysctls']) {
    if (isSet(host[field])) {
      refuse(`HostConfig.${field}`)
    }
  }
  if (host.MaskedPaths !== undefined && host.MaskedPaths !== null) {
    refuse("changing the container's masked paths")
  }
  if (host.ReadonlyPaths !== undefined && host.ReadonlyPaths !== null) {
    refuse("changing the container's read-only paths")
  }
  checkNamespaces(host)
  checkPlain(host)
  return {
    ...host,
    ...cappedResources(host, grant),
    PortBindings: loopbackPorts(host.PortBindings),
    RestartPolicy: { Name: 'no' },
  }
}
