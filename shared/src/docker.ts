import { z } from 'zod'

/** Containers one agent may hold at once, running or stopped. */
export const DOCKER_CONTAINERS_MAX = 20

/** Where a sandbox finds its guarded Docker socket, which is also Docker's default path there. */
export const SANDBOX_DOCKER_SOCKET = '/run/docker.sock'

/** The guarded socket's file name in the sandbox's run folder, which Docker's path links to. */
export const DOCKER_SOCKET_FILE = 'docker.sock'

/**
 * What the agent's guarded Docker socket applies, as the control plane and the sandbox hand it to
 * the process that runs it: its own folders, what stays hidden in them, and its caps.
 */
export const dockerGrant = z.object({
  /** Folders containers may see, read-only; real paths whose parents the agent cannot rename. */
  roots: z.array(z.string()),
  /** Paths containers never see, though a root holds them: credentials and hidden paths. */
  hidden: z.array(z.string()),
  /** The agent's memory cap in MiB, the default and ceiling of each container; null for none. */
  memory_mb: z.int().positive().nullable(),
  /** The agent's CPU cap in percent of one core, likewise; null for none. */
  cpu_percent: z.int().positive().nullable(),
})
export type DockerGrant = z.infer<typeof dockerGrant>

/** The caps the control plane reads for the agent's containers, before the sandbox adds folders. */
export type DockerPlan = Pick<DockerGrant, 'memory_mb' | 'cpu_percent'>

/** Why the Docker switch does nothing for the agent: no daemon answers, or it runs unsandboxed. */
export type DockerUnavailable = 'no_daemon' | 'unsandboxed'

/** The agent's Docker switch and whether it can apply here. */
export interface DockerAccess {
  on: boolean
  unavailable: DockerUnavailable | null
}

/** What turning Docker on gives the agent, for the switch's tooltip and its confirmation. */
export const DOCKER_HINT =
  'Lets the agent run containers through a guarded Docker socket: only its own containers, ' +
  'networks and volumes, its folders read-only, no privileged or host-namespace containers. ' +
  "Containers still run on this machine's kernel and use its network, outside the agent's " +
  'allowlist, and the Docker daemon pulls images with that network too.'

/** What turning it off or archiving the agent does to what it made. */
export const DOCKER_OFF_CONSEQUENCE = 'Removes its containers, networks, volumes and built images'

export const DOCKER_UNAVAILABLE: Readonly<Record<DockerUnavailable, string>> = {
  no_daemon: 'No Docker daemon answers on this machine',
  unsandboxed: 'Follows your user: unsandboxed, it reaches Docker as you do',
}
