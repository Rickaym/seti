import { z } from 'zod'
import { formatBytes } from './attachments.js'

/** Where a sandbox with Docker on finds its engine's socket, in its own /tmp. */
// eslint-disable-next-line sonarjs/publicly-writable-directories -- the sandbox's /tmp is its own
export const SANDBOX_DOCKER_SOCKET = '/tmp/seti-containers/docker.sock'

/** The address in the engine's network where containers reach the agent's egress proxy. */
// eslint-disable-next-line sonarjs/no-clear-text-protocols -- a proxy inside the engine; TLS tunnels
export const CONTAINER_PROXY_URL = 'http://10.0.2.2:3128'

/**
 * Why the Docker switch does nothing for the agent: the host lacks a part, other agents hold
 * every id slice this host has, it is unsandboxed, or its sandbox is on this machine's network.
 */
export type DockerUnavailable =
  'no_uidmap' | 'no_subids' | 'no_engine' | 'no_scopes' | 'in_use' | 'unsandboxed' | 'host_network'

/** Why an agent with Host network on has no Docker, and why Host network waits for Docker off. */
export const DOCKER_NEEDS_OWN_NETWORK = "Docker needs the sandbox's own network"

/** Why Seti stopped an agent's engine for its disk budget, and what starts it again. */
export interface DockerStop {
  kind: 'floor' | 'cap'
  why: string
  lever: string
}

/** The agent's Docker switch and whether it can apply here. */
export interface DockerAccess {
  on: boolean
  unavailable: DockerUnavailable | null
  /** The agents that hold every id slice, when `unavailable` is `in_use`. */
  holders: string[]
  /** Set while Seti keeps its engine stopped for the disk budget. */
  stopped: DockerStop | null
}

/** What starts an engine stopped for a nearly full disk again. */
export const DOCKER_FLOOR_LEVER = 'It starts again at its next turn once the disk has room'

/** What starts an engine stopped for its storage cap again. */
export const DOCKER_CAP_LEVER = 'It stays stopped until Docker is turned off, which removes its storage, and on'

/** What an access change does to a running engine, shown before and logged when it happens. */
export const DOCKER_ACCESS_RESTART =
  "A change to its folders, home access, SSH or hidden paths restarts its engine at the agent's next turn, " +
  'which stops its running containers; images and volumes stay'

/** What turning Docker on gives the agent, for the switch's tooltip and its confirmation. */
export const DOCKER_HINT =
  'Runs a Docker engine of its own beside the agent, behind its sandbox: docker and docker compose ' +
  'work, containers see only its folders, share its private localhost and reach the internet only ' +
  'through its allowlist. Pulls, builds and containers get its proxy settings, so registries and ' +
  "package hosts they use must be on the agent's allowlist. Containers count against the agent's " +
  "memory and CPU caps. They still share this machine's kernel."

/** What turning it off or archiving the agent does to what it made. */
export const DOCKER_OFF_CONSEQUENCE = 'Stops its engine and removes its containers, images and volumes'

export const DOCKER_UNAVAILABLE: Readonly<Record<DockerUnavailable, string>> = {
  no_uidmap: 'Needs the uidmap package (newuidmap and newgidmap)',
  no_subids: 'Needs a subordinate id range of 65536 for this user in /etc/subuid and /etc/subgid',
  no_engine: 'Needs the Docker engine binaries (dockerd, containerd, runc, docker-proxy, docker), ip and iptables',
  no_scopes: "Needs systemd user scopes, which hold the engine to the agent's caps",
  in_use: 'Docker is in use by other agents',
  unsandboxed: 'Follows your user: unsandboxed, it reaches Docker as you do',
  host_network: `${DOCKER_NEEDS_OWN_NETWORK}; Host network is on`,
}

/** Why the switch cannot apply, or why Seti keeps the engine stopped; null if neither. */
export function dockerReason(access: DockerAccess): string | null {
  if (access.unavailable === 'in_use' && access.holders.length > 0) {
    const count = access.holders.length === 1 ? 'one' : String(access.holders.length)
    return `Docker is in use by ${access.holders.join(', ')}; this host allows ${count} at a time`
  }
  if (access.unavailable !== null) {
    return DOCKER_UNAVAILABLE[access.unavailable]
  }
  return access.stopped === null ? null : `Stopped: ${access.stopped.why}. ${access.stopped.lever}`
}

/** One kind of Docker data, as `docker system df` reports it. */
export interface DockerPart {
  count: number
  bytes: number
  /** What removing the unused ones would free. */
  reclaimable_bytes: number
}

/** An image no container uses, which Prune unused removes. */
export interface UnusedImage {
  /** Docker's id for it, `sha256:` and 64 hex digits; a prune removes exactly the ids it was shown. */
  id: string
  /** Its tag a registry knows, else its first tag, else its short id. */
  name: string
  bytes: number
  /** It carries no registry digest: built or loaded on this machine, so it cannot be pulled again. */
  built_here: boolean
}

/** Docker's disk use, read from the daemon by the storage worker; null fields Docker did not say. */
export interface DockerUsage {
  images: DockerPart
  containers: DockerPart
  volumes: DockerPart
  build_cache: DockerPart
  total_bytes: number
  /** What Prune unused frees: images no container uses and build cache no build uses. */
  prunable_bytes: number
  measured_at: string
  /** Docker's data root, such as /var/lib/docker; null when Docker did not say. */
  root_dir: string | null
  /** The Disks row (its path) of the disk the data root is on; null for a disk Seti does not watch. */
  disk_path: string | null
  /** The largest images Prune unused would remove, largest first. */
  unused_images: UnusedImage[]
  /** How many images Prune unused would remove; more than `unused_images` names when many. */
  unused_image_count: number
  /** How many of all of them were built or loaded here, not only of those named. */
  unused_built_here_count: number
}

/** The images a prune would remove, read from Docker when its confirmation opens. */
export interface DockerUnused {
  images: UnusedImage[]
  built_here_count: number
}

const IMAGE_ID = /^sha256:[0-9a-f]{64}$/

/** A listed image a prune left, and why. */
export interface PruneSkip {
  name: string
  why: string
}

/** Pruning removes images and build cache for good, so the caller says it means it. */
export const dockerPruneInput = z.object({
  confirm: z.literal(true, 'confirm the prune'),
  /** The ids of the images the confirmation listed; any other image stays. */
  images: z.array(z.string().regex(IMAGE_ID)).max(10_000),
})
export type DockerPruneInput = z.input<typeof dockerPruneInput>

export interface DockerPruneResult {
  images_deleted: number
  freed_bytes: number
  /** Listed images it left, such as one a container started using since the list was read. */
  skipped: PruneSkip[]
}

/** Docker counts as one of a disk's largest consumers from this share of its used space. */
const DOCKER_SHARE = 0.2

/** "Docker holds 128 GB of it" when Docker takes a large share of the used space; else null. */
export function diskDockerText(disk: {
  total_bytes: number
  free_bytes: number
  docker_bytes?: number
}): string | null {
  const used = disk.total_bytes - disk.free_bytes
  if (disk.docker_bytes === undefined || used <= 0 || disk.docker_bytes < used * DOCKER_SHARE) {
    return null
  }
  return `Docker holds ${formatBytes(disk.docker_bytes)} of it`
}
