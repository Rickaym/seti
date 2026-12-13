import type { ReachLever } from './reach.js'

/** The days of history the scan of an agent outside the sandbox reads. */
export const MOVING_DAYS = 30

/**
 * What an agent outside the sandbox used that the sandbox refuses or changes: a folder outside
 * its own, a login of the user's, an SSH host, the host's Docker, a chosen TCP port it served, a
 * service on this machine, traffic that is not HTTP, a web host off its allowlist, an MCP server
 * whose config holds keys, Seti's own data, or a working folder no sandbox opens.
 */
export const MOVING_KINDS = [
  'folder',
  'login',
  'ssh',
  'docker',
  'listen',
  'service',
  'network',
  'host',
  'mcp',
  'seti',
  'blocked',
] as const
export type MovingKind = (typeof MOVING_KINDS)[number]

/** The user's logins an agent outside the sandbox can use, by what holds them. */
export const LOGIN_KINDS = [
  'gh',
  'git_ssh',
  'ssh_keys',
  'aws',
  'gcloud',
  'az',
  'kubectl',
  'registry',
  'secrets',
] as const
export type LoginKind = (typeof LOGIN_KINDS)[number]

/** Each login as the list names it. */
export const LOGIN_NAMES: Readonly<Record<LoginKind, string>> = {
  gh: 'GitHub CLI login',
  git_ssh: 'Git over SSH',
  ssh_keys: 'Your SSH keys',
  aws: 'AWS CLI login',
  gcloud: 'Google Cloud login',
  az: 'Azure login',
  kubectl: 'Kubernetes config',
  registry: 'Package or registry token',
  secrets: 'Stored passwords and tokens',
}

/**
 * One thing the agent used in the window that the sandbox refuses or changes, with Seti's own
 * sentences for what changes and the plain fix, and the one lever for that fix. It names
 * folders, hosts, ports and kinds; never a command line, a file's contents or a value.
 */
export interface MovingItem {
  /** Such as 'folder:/abs', 'login:gh', 'ssh:db-1', 'service:5432', 'host:api.example.com:443'. */
  key: string
  kind: MovingKind
  name: string
  /** The tool calls in the window that used it; 0 where it comes from settings, not calls. */
  count: number
  /** The last UTC day a call used it; null where it comes from settings. */
  last_day: string | null
  /** A folder the agent wrote in, not only read. */
  write: boolean
  /** What changes in the sandbox. */
  why: string
  /** What keeps it working there. */
  fix: string
  lever: ReachLever
}

/** What would change for an agent outside the sandbox if it ran in it, from its last 30 days. */
export interface AgentMoving {
  days: number
  /** The first UTC day the scan covers: the later of the window's start and the agent's. */
  since: string
  /** The scan has read the whole window; until then Seti reads the rest in the background. */
  complete: boolean
  items: MovingItem[]
}

/** The address classes an open agent's socket peers fall in; `bound` is a UDP port it listens on. */
export const SOCKET_CLASSES = ['loopback', 'private', 'metadata', 'public', 'bound'] as const
export type SocketClass = (typeof SOCKET_CLASSES)[number]

export type SocketProto = 'tcp' | 'udp'

/** Samples of an open agent's sockets of one protocol, class and port in the window. */
export interface SocketUse {
  proto: SocketProto
  class: SocketClass
  /** The peer's port, the port bound for `bound`, or 0 for ports past the day's cap. */
  port: number
  samples: number
  last_day: string
}

/** A socket use as one short phrase, such as "UDP to private hosts, port 5060". */
export function socketPhrase(use: Pick<SocketUse, 'proto' | 'class' | 'port'>): string {
  const proto = use.proto.toUpperCase()
  const port = use.port === 0 ? 'other ports' : `port ${String(use.port)}`
  const where: Readonly<Record<SocketClass, string>> = {
    loopback: 'to this machine',
    private: 'to private hosts',
    metadata: 'to the cloud metadata address',
    public: 'to public hosts',
    bound: 'bound',
  }
  return `${proto} ${where[use.class]}, ${port}`
}
