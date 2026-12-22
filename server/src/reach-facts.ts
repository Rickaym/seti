import {
  reachWhy,
  type ReachIsolation,
  type ReachItem,
  type ReachLever,
  type ReachUse,
  type ReachWhy,
  type RefusedReason,
  type SocketUse,
  type Task,
  type TaskAccessView,
} from '@seti/shared'

/** How the agent's model calls are signed: a login, a token, a connection's key, or none. */
export type ModelLogin =
  { kind: 'token' | 'login' | 'none' | 'chatgpt' | 'claude' } | { kind: 'key'; connection: string | null }

/** Everything an agent's reach is built from, read once; names and states, never a value. */
export interface ReachFacts {
  task: Task
  access: TaskAccessView
  isolation: ReachIsolation
  /** The install's sandbox setting is on. */
  sandboxHere: boolean
  /** Its HTTP goes through its egress proxy, sandboxed or with the proxy outside. */
  proxied: boolean
  provider: string
  model: ModelLogin
  connections: { id: string; name: string; hosts: string[] }[]
  sharedHosts: number
  credentialHosts: number
  /**
   * Hosts and ports its sandbox refused that no allowlist entry lets through now, and those the
   * hard refuse list stopped whatever let them through.
   */
  refused: { host: string; port: number; count: number; reason?: RefusedReason }[]
  /** Shared and credential allowlist entries that name this machine, which the proxy refuses. */
  machineEntries: { entry: string; source: 'default' | 'credential' }[]
  /** Its folder of files and documents. */
  files: string
  /** MCP use per server name as the usage roll-up counts it. */
  mcpUse: ReadonlyMap<string, ReachUse>
  /** What its proxy let through per route, such as `github` or `connection:<id>`. */
  routeUse: ReadonlyMap<string, ReachUse>
  /** On Host network: its sockets' samples in the window by protocol, class and port. */
  sockets: readonly SocketUse[]
}

type ItemBase = Pick<ReachItem, 'key' | 'group' | 'name' | 'state' | 'source' | 'lever'>

/** An item with nothing to say beyond what it names. */
export const reachItem = (base: ItemBase & Partial<ReachItem>): ReachItem => ({
  detail: null,
  why: null,
  agent_ask: null,
  ea_may: false,
  used: null,
  ...base,
})

export const NO_LEVER: ReachLever = { kind: 'none' }

export const switchOf = (key: string): ReachLever => ({ kind: 'switch', key })

/** Why an agent outside the sandbox has this machine's access, and the lever that changes it. */
export const outside = (facts: ReachFacts): { why: ReachWhy; lever: ReachLever } =>
  facts.sandboxHere
    ? { why: reachWhy('sandbox_off'), lever: switchOf('sandbox') }
    : { why: reachWhy('sandbox_off_here'), lever: { kind: 'page', page: 'sandbox' } }

/** An item this machine's own access stands in for, outside the sandbox. */
export const hostItem = (
  facts: ReachFacts,
  base: Omit<ItemBase, 'state' | 'source' | 'lever'> & Pick<Partial<ReachItem>, 'detail'>,
): ReachItem => reachItem({ ...base, state: 'host', source: 'fixed', ...outside(facts) })
