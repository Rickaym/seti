/** Where a sandbox with Docker on finds its engine's socket, in its own /tmp. */
// eslint-disable-next-line sonarjs/publicly-writable-directories -- the sandbox's /tmp is its own
export const SANDBOX_DOCKER_SOCKET = '/tmp/seti-containers/docker.sock'

/** The address in the engine's network where containers reach the agent's egress proxy. */
// eslint-disable-next-line sonarjs/no-clear-text-protocols -- a proxy inside the engine; TLS tunnels
export const CONTAINER_PROXY_URL = 'http://10.0.2.2:3128'

/** Why the Docker switch does nothing for the agent: the host lacks a part, or it is unsandboxed. */
export type DockerUnavailable = 'no_uidmap' | 'no_subids' | 'no_engine' | 'no_scopes' | 'unsandboxed'

/** The agent's Docker switch and whether it can apply here. */
export interface DockerAccess {
  on: boolean
  unavailable: DockerUnavailable | null
}

/** What turning Docker on gives the agent, for the switch's tooltip and its confirmation. */
export const DOCKER_HINT =
  'Runs a Docker engine of its own beside the agent, behind its sandbox: docker and docker compose ' +
  'work, containers see only its folders, share its private localhost and reach the internet only ' +
  "through its allowlist, and image pulls go through it too. Containers count against the agent's " +
  "memory and CPU caps. They still share this machine's kernel. Registries it pulls from must be " +
  "on the agent's allowlist."

/** What turning it off or archiving the agent does to what it made. */
export const DOCKER_OFF_CONSEQUENCE = 'Stops its engine and removes its containers, images and volumes'

export const DOCKER_UNAVAILABLE: Readonly<Record<DockerUnavailable, string>> = {
  no_uidmap: 'Needs the uidmap package (newuidmap and newgidmap)',
  no_subids: 'Needs a subordinate id range of 65536 for this user in /etc/subuid and /etc/subgid',
  no_engine: 'Needs the Docker engine binaries (dockerd, containerd, runc, docker-proxy, docker), ip and iptables',
  no_scopes: "Needs systemd user scopes, which hold the engine to the agent's caps",
  unsandboxed: 'Follows your user: unsandboxed, it reaches Docker as you do',
}
