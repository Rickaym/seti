import { MACHINE_REFUSAL } from './machine-hosts.js'
import type { ReachPage } from './reach.js'
import { WORKER_STARTS_NONE, WORKERS_NEED_CONTROL } from './seti-control.js'

/** Why an item an agent could reach is off, limited or this machine's own: a closed list. */
export const REACH_REASONS = [
  'default_off',
  'credential_off',
  'own_off',
  'held_by_starter',
  'no_token',
  'no_role',
  'missing_key',
  'no_login',
  'sign_in',
  'sign_in_expired',
  'not_connected',
  'plugin_off',
  'runtime_lacks',
  'values_outside',
  'not_allowed',
  'not_http',
  'net_not_carried',
  'host_service',
  'read_only',
  'docker_unavailable',
  'control_level',
  'worker_starts_none',
  'sandbox_off',
  'sandbox_off_here',
  'host_network',
  'ssh_on_host_network',
  'no_tcp_bind',
  'cloud_identity',
  'this_machine',
] as const
export type ReachReason = (typeof REACH_REASONS)[number]

/** A reason as every surface says it: its code and Seti's own sentence, never an agent's words. */
export interface ReachWhy {
  code: ReachReason
  text: string
}

const fixed = (text: string) => () => text

/** Each reason's sentence; `detail` is a name, a count or a sentence Seti wrote, never a value. */
const REACH_TEXT: Readonly<Record<ReachReason, (detail: string) => string>> = {
  default_off: fixed('Off by default for every agent'),
  credential_off: (credential) => `Off in its credential, ${credential}`,
  own_off: fixed('Turned off for this agent'),
  held_by_starter: fixed('Withheld: the agent that started it lacks it'),
  no_token: fixed('Its credential has no GitHub token'),
  no_role: fixed('Its credential has no AWS role'),
  missing_key: (hosts) => `No key for ${hosts}`,
  no_login: fixed('No model sign-in or key for its runtime'),
  sign_in: fixed('Needs a sign-in'),
  sign_in_expired: fixed('Sign-in expired'),
  not_connected: fixed('It did not connect in its last session'),
  plugin_off: (plugin) => `Comes with the plugin ${plugin}, which is off for this agent`,
  runtime_lacks: (text) => text,
  values_outside: fixed('Its config holds keys, which stay outside the sandbox'),
  not_allowed: (times) => `Refused ${times}: not on its allowlist`,
  not_http: fixed('Only HTTP and HTTPS leave the sandbox'),
  net_not_carried: fixed('Seti does not carry raw connections to network hosts yet'),
  host_service: fixed('Services on this machine are outside the sandbox'),
  read_only: fixed('Added read only'),
  docker_unavailable: (text) => text,
  control_level: fixed(WORKERS_NEED_CONTROL),
  worker_starts_none: fixed(WORKER_STARTS_NONE),
  sandbox_off: fixed("Its sandbox is off, so it has this machine's own access"),
  sandbox_off_here: fixed('The sandbox setting is off on this Seti'),
  host_network: fixed("Host network is on, so its sandbox shares this machine's network"),
  ssh_on_host_network: fixed('Host network leaves out SSH keys, which only the proxy routes to their hosts'),
  no_tcp_bind: fixed('Host network refuses a chosen TCP port; a listener gets a random one from the ephemeral range'),
  cloud_identity: fixed("Host network reaches this machine's cloud metadata address and identity, where it has one"),
  this_machine: fixed(MACHINE_REFUSAL),
}

/** The reason with its sentence. */
export const reachWhy = (code: ReachReason, detail = ''): ReachWhy => ({ code, text: REACH_TEXT[code](detail) })

/** "once" or "14 times", for a refusal count. */
export const reachTimes = (count: number): string => (count === 1 ? 'once' : `${String(count)} times`)

/** A settings page a lever opens, by the name the settings list gives it. */
export const REACH_PAGE_LABELS: Readonly<Record<ReachPage, string>> = {
  sandbox: 'Sandbox',
  credentials: 'Credentials',
  mcp: 'MCP servers',
  runtimes: 'Runtimes',
}
