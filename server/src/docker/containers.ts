import { DOCKER_CONTAINERS_MAX, type DockerGrant } from '@seti/shared'
import { OWNER_LABEL } from './daemon.js'
import { cappedResources, checkHostConfig } from './host-config.js'
import { planMounts, type RootVolume } from './mounts.js'
import { DockerRefusal, recordOf, refuse, refuseUnknown, stringsOf, textOf } from './refusal.js'

/** An object the daemon knows, by its full id, and whether the agent made it. */
export interface Found {
  id: string
  owned: boolean
}

/** What the policy asks the daemon before it decides; the proxy answers from the daemon. */
export interface Lookup {
  container: (ref: string) => Promise<Found | null>
  network: (ref: string) => Promise<Found | null>
  volume: (name: string) => Promise<Found | null>
  /** How many containers the agent holds now, running or not. */
  containers: () => Promise<number>
}

export interface Scope {
  taskId: string
  grant: DockerGrant
  lookup: Lookup
}

/** A container create as Seti forwards it, with what must exist first. */
export interface PreparedCreate {
  body: Record<string, unknown>
  /** Named volumes it uses that do not exist yet, which Seti makes with the agent's label. */
  volumes: string[]
  roots: RootVolume[]
  /** The agent's own network, when the container takes the default one. */
  network: string | null
}

const CONFIG_KEYS = new Set([
  'Hostname',
  'Domainname',
  'User',
  'AttachStdin',
  'AttachStdout',
  'AttachStderr',
  'ExposedPorts',
  'Tty',
  'OpenStdin',
  'StdinOnce',
  'Env',
  'Cmd',
  'Healthcheck',
  'ArgsEscaped',
  'Image',
  'Volumes',
  'WorkingDir',
  'Entrypoint',
  'NetworkDisabled',
  'MacAddress',
  'OnBuild',
  'Labels',
  'StopSignal',
  'StopTimeout',
  'Shell',
  'HostConfig',
  'NetworkingConfig',
])
const ENDPOINT_KEYS = new Set([
  'IPAMConfig',
  'Links',
  'Aliases',
  'MacAddress',
  'NetworkID',
  'EndpointID',
  'Gateway',
  'IPAddress',
  'IPPrefixLen',
  'IPv6Gateway',
  'GlobalIPv6Address',
  'GlobalIPv6PrefixLen',
  'DNSNames',
  'GwPriority',
])
const DEFAULT_NETWORKS = new Set(['', 'default', 'bridge'])

/** The network an agent's containers join when they name none, apart from every other container. */
export const agentNetwork = (taskId: string) => `seti-${taskId.slice(0, 8)}`

const notOwned = (what: string) =>
  new DockerRefusal(`Seti's Docker access reaches only this agent's own objects; ${what} is not one of them`)

async function ownedContainer(scope: Scope, ref: string): Promise<string> {
  const found = await scope.lookup.container(ref)
  if (found === null) {
    throw new DockerRefusal(`No such container: ${ref}`, 404)
  }
  if (!found.owned) {
    throw notOwned(`the container ${ref}`)
  }
  return found.id
}

/** A network the agent names: its own, or one that does not exist yet, which the daemon refuses. */
async function checkNetwork(scope: Scope, name: string): Promise<void> {
  const found = await scope.lookup.network(name)
  if (found !== null && !found.owned) {
    throw notOwned(`the network ${name}`)
  }
}

async function networkMode(scope: Scope, mode: string): Promise<{ mode: string; agent: boolean }> {
  if (DEFAULT_NETWORKS.has(mode)) {
    return { mode: agentNetwork(scope.taskId), agent: true }
  }
  if (mode === 'host') {
    return refuse("NetworkMode host: a container never shares the host's network namespace")
  }
  if (mode === 'none') {
    return { mode, agent: false }
  }
  if (mode.startsWith('container:')) {
    return { mode: `container:${await ownedContainer(scope, mode.slice('container:'.length))}`, agent: false }
  }
  await checkNetwork(scope, mode)
  return { mode, agent: false }
}

async function endpoints(scope: Scope, raw: unknown): Promise<{ config: Record<string, unknown>; agent: boolean }> {
  const config: Record<string, unknown> = {}
  let agent = false
  for (const [name, value] of Object.entries(recordOf(raw))) {
    const endpoint = recordOf(value)
    refuseUnknown(endpoint, ENDPOINT_KEYS, `EndpointsConfig.${name}`)
    if (DEFAULT_NETWORKS.has(name)) {
      config[agentNetwork(scope.taskId)] = endpoint
      agent = true
      continue
    }
    await checkNetwork(scope, name)
    config[name] = endpoint
  }
  return { config, agent }
}

async function volumesFrom(scope: Scope, raw: unknown): Promise<string[]> {
  const out: string[] = []
  for (const entry of stringsOf(raw)) {
    const [ref = '', mode] = entry.split(':')
    const id = await ownedContainer(scope, ref)
    out.push(mode === undefined ? id : `${id}:${mode}`)
  }
  return out
}

/** Named volumes the container uses: the agent's own, or new ones Seti makes with its label. */
async function newVolumes(scope: Scope, names: readonly string[]): Promise<string[]> {
  const missing: string[] = []
  for (const name of new Set(names)) {
    const found = await scope.lookup.volume(name)
    if (found === null) {
      missing.push(name)
    } else if (!found.owned) {
      throw notOwned(`the volume ${name}`)
    }
  }
  return missing
}

/**
 * Checks a container create and returns it as Seti forwards it: labelled as the agent's, its
 * binds through the agent's folder volumes, its networks and volumes the agent's own.
 */
export async function prepareCreate(raw: unknown, scope: Scope): Promise<PreparedCreate> {
  const body = recordOf(raw)
  refuseUnknown(body, CONFIG_KEYS, 'Config')
  if ((await scope.lookup.containers()) >= DOCKER_CONTAINERS_MAX) {
    refuse(`more than ${String(DOCKER_CONTAINERS_MAX)} containers for one agent; remove some first`)
  }
  const hostIn = recordOf(body.HostConfig)
  const host = checkHostConfig(hostIn, scope.grant)
  const mounts = planMounts(scope.taskId, hostIn, scope.grant)
  const mode = await networkMode(scope, textOf(hostIn.NetworkMode))
  const networking = recordOf(body.NetworkingConfig)
  const nets = await endpoints(scope, networking.EndpointsConfig)
  const from = await volumesFrom(scope, hostIn.VolumesFrom)
  return {
    body: {
      ...body,
      Labels: { ...recordOf(body.Labels), [OWNER_LABEL]: scope.taskId },
      HostConfig: { ...host, Binds: mounts.binds, Mounts: mounts.mounts, NetworkMode: mode.mode, VolumesFrom: from },
      NetworkingConfig: { ...networking, EndpointsConfig: nets.config },
    },
    volumes: await newVolumes(scope, mounts.volumes),
    roots: mounts.roots,
    network: mode.agent || nets.agent ? agentNetwork(scope.taskId) : null,
  }
}

const EXEC_KEYS = new Set([
  'AttachStdin',
  'AttachStdout',
  'AttachStderr',
  'ConsoleSize',
  'DetachKeys',
  'Tty',
  'Env',
  'Cmd',
  'Privileged',
  'User',
  'WorkingDir',
])

/** An exec in one of the agent's containers: never privileged, whatever user it runs as. */
export function checkExec(raw: unknown): Record<string, unknown> {
  const body = recordOf(raw)
  refuseUnknown(body, EXEC_KEYS, 'Exec')
  if (body.Privileged === true) {
    refuse('privileged exec')
  }
  return body
}

const UPDATE_KEYS = new Set([
  'CpuShares',
  'Memory',
  'MemoryReservation',
  'MemorySwap',
  'MemorySwappiness',
  'NanoCpus',
  'PidsLimit',
  'CpusetCpus',
  'CpusetMems',
  'BlkioWeight',
  'Ulimits',
  'RestartPolicy',
  'CpuQuota',
  'CpuPeriod',
])

/** A resource update of one of the agent's containers, held to its caps and never restarting. */
export function checkUpdate(raw: unknown, grant: DockerGrant): Record<string, unknown> {
  const body = recordOf(raw)
  refuseUnknown(body, UPDATE_KEYS, 'Update')
  const caps = cappedResources(body, grant)
  const kept = Object.fromEntries(Object.entries(caps).filter(([key]) => key in body || key === 'MemorySwap'))
  if (!('Memory' in body)) {
    delete kept.MemorySwap
  }
  return { ...body, ...kept, ...('RestartPolicy' in body ? { RestartPolicy: { Name: 'no' } } : {}) }
}
