import { z } from 'zod'
import type { ChangeKind } from './change-requests.js'
import type { AgentMoving, SocketUse } from './reach-moving.js'
import type { ReachWhy } from './reach-words.js'

/** The groups of an agent's reach, in the order every surface shows them. */
export const REACH_GROUPS = ['network', 'keys', 'tools', 'files', 'seti', 'docker'] as const
export type ReachGroup = (typeof REACH_GROUPS)[number]

/**
 * Whether the agent runs in Seti's sandbox with its own network, in it on this machine's network
 * (Host network), or outside it with this machine's own access.
 */
export type ReachIsolation = 'closed' | 'open' | 'none'

/**
 * On; off; on but not working, such as a missing key or an expired sign-in; or this machine's own
 * access, for an agent outside the sandbox. Off is least privilege, never an error.
 */
export type ReachState = 'on' | 'off' | 'limited' | 'host'

/** Where the state comes from: every agent's default, its credential, its own choice, or Seti. */
export type ReachSource = 'default' | 'credential' | 'own' | 'fixed'

/** A settings page a lever opens. */
export type ReachPage = 'sandbox' | 'credentials' | 'mcp' | 'runtimes'

/** The one thing that changes an item; only the user pulls it. */
export type ReachLever =
  | { kind: 'switch'; key: string }
  | { kind: 'allow_host'; host: string; port: number }
  | { kind: 'add_folder'; path: string; read_only: boolean }
  | { kind: 'sign_in'; server: string }
  | { kind: 'page'; page: ReachPage }
  | { kind: 'none' }

/** What the agent used of an item in the window; `writes` is null where Seti does not tell them. */
export interface ReachUse {
  requests: number
  writes: number | null
  last_day: string
}

/** One thing the agent can reach, or could with a lever; names and states, never a value. */
export interface ReachItem {
  /** Such as 'ssh:db-1', 'mcp:linear', 'connection:<id>', 'host:api.example.com:443', 'folder:/abs'. */
  key: string
  group: ReachGroup
  name: string
  detail: string | null
  state: ReachState
  source: ReachSource
  /** Why it is not plainly on; null when it is. */
  why: ReachWhy | null
  lever: ReachLever
  /** The request_change kind the agent asks for it with; null when it cannot ask. */
  agent_ask: ChangeKind | null
  /** The EA may change it on the user's yes. */
  ea_may: boolean
  used: ReachUse | null
}

/** The routes that let a request through the egress proxy, with a connection named by its id. */
export const REACH_ROUTES = ['model', 'github', 'aws', 'ssh', 'mcp', 'allowlist'] as const
export type ReachVia = (typeof REACH_ROUTES)[number] | `connection:${string}`

const CONNECTION_VIA = /^connection:[\w-]{1,64}$/

export const isReachVia = (value: unknown): value is ReachVia =>
  typeof value === 'string' && ((REACH_ROUTES as readonly string[]).includes(value) || CONNECTION_VIA.test(value))

export const reachVia = z.custom<ReachVia>(isReachVia, 'not a route')

/** The host the proxy counts a request under when its own name cannot be kept. */
export const OTHER_HOST = 'other'

const DNS_NAME = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/
const IPV6 = /^[0-9a-f:.]{2,45}$/

/** A host name or address as a request names it, so no other text is kept as a host. */
export const countableHost = (host: string): boolean =>
  host.length <= 253 && (DNS_NAME.test(host) || (host.includes(':') && IPV6.test(host)))

/** A host, port and route the agent's proxy let requests through to in the window. */
export interface ReachedHost {
  host: string
  port: number
  via: ReachVia
  requests: number
  writes: number
  last_day: string
}

/** What one agent can reach, in groups, and why each item that is not on is not. */
export interface AgentReach {
  task_id: string
  isolation: ReachIsolation
  /** The window `used` counts, in days up to today. */
  days: number
  /** The first UTC day Seti counted this agent's requests; the window starts no earlier. */
  counting_since: string
  items: ReachItem[]
  /** The hosts its proxy let through in the window, most requests first. */
  reached: ReachedHost[]
  /** On Host network: its sockets' protocols, address classes and ports in the window. */
  sockets: SocketUse[]
  /**
   * Outside the sandbox on an install whose sandbox is on: what would change in the sandbox, from
   * its last 30 days. Null otherwise, and for every reader but the user and the EA.
   */
  moving: AgentMoving | null
}

const REACH_DAYS_MAX = 30

export const reachQuery = z.object({ days: z.coerce.number().int().min(1).max(REACH_DAYS_MAX).default(7) })
