import { getDomain } from 'tldts'
import { z } from 'zod'
import { connectionEnv, connectionHost, connectionValue } from './connections.js'
import { deskDefinition } from './desk.js'
import {
  describeHostPattern,
  HOST_OR_PATTERN,
  hostPatternCaution,
  hostPatternRefusal,
  isHostPattern,
  isSubdomainWildcard,
  tenantOf,
} from './host-patterns.js'
import { isRecord, orDefault, type ResponseSchema } from './lenient.js'
import { machineHostRefusal } from './machine-hosts.js'
import { SETI_LINE_MAX } from './seti-commands/limits.js'
import { sharedToolProposal, type SharedToolChange } from './shared-tools.js'

/**
 * Changes an agent may ask the user for. Nothing else is requestable: the sandbox, Bypass,
 * permission modes and rules, security settings, secret values and other agents stay the user's.
 */
export const CHANGE_KINDS = ['allow_host', 'api_key', 'mcp_server', 'shared_tool', 'command', 'desk'] as const
export type ChangeKind = (typeof CHANGE_KINDS)[number]

/** Who an allowed host reaches: the agent that asked, or every sandboxed agent. */
export const HOST_SCOPES = ['agent', 'all'] as const
export type HostScope = (typeof HOST_SCOPES)[number]

export const HTTPS_PORT = 443

const HOST_NAME = /^(\*\.)?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/
const IPV4 = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/
const LOCAL_NAMES = ['localhost', '.localhost', '.local', '.internal', '.lan', '.home.arpa']

/** Loopback, private, shared and link-local IPv4 ranges: this machine and its networks. */
function internalIpv4(host: string): boolean {
  const match = IPV4.exec(host)
  if (match === null) {
    return false
  }
  const [a, b] = [Number(match[1]), Number(match[2])]
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)
  )
}

/** Why an agent may never ask for the host, or null when it may. */
export function hostRefusal(host: string): string | null {
  const machine = machineHostRefusal(host)
  if (machine !== null) {
    return machine
  }
  if (LOCAL_NAMES.some((name) => host === name.replace(/^\./, '') || host.endsWith(name))) {
    return 'Hosts on this machine or its local network are never requestable'
  }
  if (internalIpv4(host)) {
    return 'Loopback, private and link-local addresses are never requestable'
  }
  if (host.startsWith('*.') && !host.slice(2).includes('.')) {
    return 'A wildcard over a whole top-level domain is never requestable'
  }
  return host.startsWith('*.') ? suffixWildcardRefusal(host.slice(2)) : null
}

/** A wildcard over a public suffix, such as *.co.uk or *.github.io, reaches strangers' sites. */
function suffixWildcardRefusal(base: string): string | null {
  return getDomain(base, { allowPrivateDomains: true }) === null
    ? `Every site under ${base} belongs to someone else; name the host`
    : null
}

/** The registrable domain a host or host pattern belongs to, such as example.co.uk. */
export const siteOf = (host: string): string => {
  const bare = host.replace(/^\*\./, '')
  return getDomain(bare, { allowPrivateDomains: true }) ?? bare
}

/** What makes a requested host broader than one name, for the card to show before Allow. */
export function hostFlags(host: string): string[] {
  const pattern = isHostPattern(host) && !isSubdomainWildcard(host) ? describeHostPattern(host) : null
  const caution = hostPatternCaution(host)
  return [
    ...(host.startsWith('*.') ? [`Wildcard: every subdomain of ${host.slice(2)}`] : []),
    ...(pattern === null ? [] : [`Pattern: ${pattern}`]),
    ...(caution === null ? [] : [caution]),
    ...(IPV4.test(host) ? ['An address, not a name: whatever runs there now'] : []),
  ]
}

const HOST_PATTERN = new RegExp(`^${HOST_OR_PATTERN}$`)

/** Why a host or host pattern may not be asked for or allowed through a request, or null. */
export function requestPatternRefusal(host: string): string | null {
  const whole = /^(\*|\{n\})\./.test(host) && tenantOf(host.slice(host.indexOf('.') + 1)) !== null
  const refusal = (whole ? hostPatternRefusal(host) : null) ?? hostRefusal(host) ?? hostPatternRefusal(host)
  if (refusal !== null || !host.startsWith('{n}.')) {
    return refusal
  }
  return suffixWildcardRefusal(host.slice(4))
}

/** A host an allow_host request names: one host, or a pattern the allowlist takes. */
export const requestHostPattern = z
  .string()
  .trim()
  .toLowerCase()
  .max(253)
  .regex(HOST_PATTERN, 'Use a host such as api.example.com, *.example.com or name{n}.example.com, without a port')
  .superRefine((host, ctx) => {
    const refusal = requestPatternRefusal(host)
    if (refusal !== null) {
      ctx.addIssue({ code: 'custom', message: refusal })
    }
  })

export const requestHost = z
  .string()
  .trim()
  .toLowerCase()
  .max(253)
  .regex(HOST_NAME, 'Use a host such as api.example.com or *.example.com, without a port')
  .superRefine((host, ctx) => {
    const refusal = hostRefusal(host)
    if (refusal !== null) {
      ctx.addIssue({ code: 'custom', message: refusal })
    }
  })

/** The most hosts one connection request names. */
const KEY_HOSTS_MAX = 5

/** A host a connection request names: a connection's host that an agent may also ask for. */
const requestKeyHost = connectionHost.superRefine((host, ctx) => {
  const refusal = hostRefusal(host)
  if (refusal !== null) {
    ctx.addIssue({ code: 'custom', message: refusal })
  }
})

/** The change itself, exactly as it would apply; the agent never gives a secret value. */
export const requestedChange = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('allow_host'),
    host: requestHostPattern,
    port: z.number().int().min(1).max(65_535).default(HTTPS_PORT),
  }),
  z.object({
    kind: z.literal('api_key'),
    env: connectionEnv,
    hosts: z.array(requestKeyHost).min(1).max(KEY_HOSTS_MAX),
    /** The value also goes into request bodies, as a login that posts it needs. */
    body: z.boolean().optional(),
  }),
  z.object({ kind: z.literal('mcp_server'), server: z.string().trim().min(1).max(255) }),
  sharedToolProposal,
  /** A Seti command for the agent itself, which Seti reads with the reply box's grammar. */
  z.object({ kind: z.literal('command'), line: z.string().trim().min(1).max(SETI_LINE_MAX) }),
  /** A whole new desk for the agent itself, which it may not save itself. */
  z.object({ kind: z.literal('desk'), desk: deskDefinition }),
])
/** A change as the agent asks for it; a shared tool is still a path Seti has not read. */
export type AskedChange = z.output<typeof requestedChange>
/**
 * A connection request as Seti stores it; `widen` when the asker's credential already has the
 * variable and the hosts are the ones Allow adds to that connection.
 */
export type KeyChange = Extract<AskedChange, { kind: 'api_key' }> & { widen?: true }
/** A Seti command as Seti stores it: the canonical line and Seti's own words for it. */
export interface CommandChange {
  kind: 'command'
  line: string
  description: string
}
/**
 * A change as Seti stores it: a shared tool carries the script Seti read when the agent asked, a
 * command the line Seti read and its description.
 */
export type RequestedChange =
  Exclude<AskedChange, { kind: 'shared_tool' | 'command' | 'api_key' }> | KeyChange | SharedToolChange | CommandChange

/** Whether the request asks to send a key the agent has to more hosts. */
export const widensKey = (change: RequestedChange): change is KeyChange & { widen: true } =>
  change.kind === 'api_key' && change.widen === true

export const REQUEST_REASON_MAX = 500
/** The window of an agent's hourly request rate; a denied ask again for a secret waits it out. */
export const REQUEST_RATE_WINDOW_MS = 60 * 60_000

export const fileChangeInput = z.object({
  change: requestedChange,
  reason: z.string().trim().min(10, 'Say in a sentence why you need it').max(REQUEST_REASON_MAX),
})
export type FileChangeInput = z.input<typeof fileChangeInput>
export type FileChangeRequest = z.output<typeof fileChangeInput>

/** The allowlist entry an allowed host request adds: always a host and one port. */
export const hostEntry = (change: Extract<RequestedChange, { kind: 'allow_host' }>) =>
  `${change.host}:${String(change.port)}`

/**
 * The connection that already holds the value a connection request names, so Allow lets the agent
 * use it and asks for no value; `replaceable` when it holds one value the user may paste over.
 * `others` counts the other agents that use it, for a request to send it to more hosts only.
 */
export interface ExistingConnection {
  name: string
  hosts: string[]
  replaceable: boolean
  others: number | null
}

const count = (n: number, word: string) => `${String(n)} ${word}${n === 1 ? '' : 's'}`
const deskCounts = (change: Extract<RequestedChange, { kind: 'desk' }>) =>
  `${count(change.desk.actions.length, 'action')} and ${count(change.desk.fields.length, 'field')}`

const bodiesToo = (change: KeyChange) => (change.body === true ? ', in request bodies too' : '')
const keyHosts = (change: KeyChange) => `${change.hosts.join(', ')}${bodiesToo(change)}`

/** The change in a few words, for reason lines, notes, the audit log and the EA. */
export function describeChange(change: RequestedChange, existing: ExistingConnection | null = null): string {
  switch (change.kind) {
    case 'allow_host':
      return `access to ${hostEntry(change)}`
    case 'api_key':
      if (change.widen === true) {
        return `${change.env} sent to ${change.hosts.join(', ')} as well${bodiesToo(change)}`
      }
      return existing === null
        ? `a new secret ${change.env} for ${keyHosts(change)}`
        : `use of the existing connection ${existing.name} for ${keyHosts(change)}`
    case 'mcp_server':
      return `the MCP server ${change.server}`
    case 'shared_tool':
      return `the shared tool ${change.name}`
    case 'command':
      return `this change: ${change.description}`
    case 'desk':
      return `a new desk with ${deskCounts(change)}`
  }
}

/**
 * What a change does, as a request's headline: a verb and its object, from the change and Seti's
 * reading of a proposed command, never the agent's reason; `everyAgent` when a host reaches all.
 */
export function changeTitle(
  request: { change: RequestedChange; existing: ExistingConnection | null },
  everyAgent = false,
): string {
  const { change, existing } = request
  switch (change.kind) {
    case 'allow_host':
      return `Let ${everyAgent ? 'every agent' : 'this agent'} reach ${hostEntry(change)}`
    case 'api_key':
      if (change.widen === true) {
        return `Send ${change.env} to ${change.hosts.join(', ')} too${bodiesToo(change)}`
      }
      return existing === null
        ? `Add the secret ${change.env} for ${keyHosts(change)}`
        : `Let this agent use ${existing.name} for ${keyHosts(change)}`
    case 'mcp_server':
      return `Turn on the MCP server ${change.server}`
    case 'shared_tool':
      return `${change.snapshot.replaces === null ? 'Publish' : 'Update'} the shared tool ${change.name}`
    case 'command':
      return change.description
    case 'desk':
      return `Save this agent's desk with ${deskCounts(change)}`
  }
}

/** The Seti command a change is, as the request card shows it; null for one no command makes. */
export function commandLineOf(change: RequestedChange): string | null {
  switch (change.kind) {
    case 'allow_host':
      return change.port === HTTPS_PORT ? `/seti:access host ${change.host} add` : null
    case 'mcp_server':
      return `/seti:mcp ${change.server} on`
    case 'command':
      return change.line
    case 'api_key':
    case 'shared_tool':
    case 'desk':
      return null
  }
}

export const CHANGE_STATES = ['pending', 'applying', 'allowed', 'denied', 'expired'] as const
export type ChangeState = (typeof CHANGE_STATES)[number]

/** A change an agent asked for, waiting on the user or answered. */
export interface ChangeRequest {
  id: string
  task_id: string
  change: RequestedChange
  /** The agent's own words for why it needs the change. */
  reason: string
  /** The credential the agent used when it asked, which a requested connection joins. */
  profile_id: string
  state: ChangeState
  /** What makes the change broad, for the card to show before Allow. */
  flags: string[]
  /** Where an allowed host went; null for other kinds and unanswered requests. */
  scope: HostScope | null
  /** For a connection request, the connection that already holds its value; otherwise null. */
  existing: ExistingConnection | null
  created_at: string
  expires_at: string
  answered_at: string | null
}

/**
 * The user's answer. Allowing a connection request may carry the key the user pasted on the card;
 * it goes straight into the connection and never into the request, the audit log or the agent.
 */
export const answerChangeInput = z.discriminatedUnion('decision', [
  z.object({
    decision: z.literal('allow'),
    scope: z.enum(HOST_SCOPES).default('agent'),
    value: connectionValue.optional(),
    /** The host or pattern the user put in place of the asked host before Allow. */
    host: requestHostPattern.optional(),
  }),
  z.object({ decision: z.literal('deny') }),
])
export type AnswerChangeInput = z.input<typeof answerChangeInput>

/** A host the sandbox refused that the user could allow: one name or address, never a wildcard. */
export const refusedHost = requestHost.refine((host) => !host.startsWith('*.'), 'Name one host, not a wildcard')

/** The user's Allow host on a host the agent's sandbox refused, for the agent or every agent. */
export const allowRefusedHostInput = z.object({ host: refusedHost, scope: z.enum(HOST_SCOPES).default('agent') })
export type AllowRefusedHostInput = z.input<typeof allowRefusedHostInput>

export const changeRequestParams = z.object({ id: z.string().trim().min(1).max(100), request_id: z.uuid() })

export const changeRequestSchema = z.object({
  id: z.string(),
  task_id: z.string(),
  change: z.custom<RequestedChange>(
    (value) => isRecord(value) && (CHANGE_KINDS as readonly unknown[]).includes(value.kind),
    'an unknown change',
  ),
  reason: orDefault('reason', z.string(), ''),
  profile_id: orDefault('profile_id', z.string(), ''),
  state: orDefault<ChangeState>('state', z.enum(CHANGE_STATES), 'expired'),
  flags: orDefault('flags', z.array(z.string()), []),
  scope: orDefault<HostScope | null>('scope', z.enum(HOST_SCOPES).nullable(), null),
  existing: orDefault<ExistingConnection | null>(
    'existing',
    z
      .object({
        name: z.string(),
        hosts: z.array(z.string()),
        replaceable: z.boolean(),
        others: z.number().nullable().default(null),
      })
      .nullable(),
    null,
  ),
  created_at: z.string(),
  expires_at: z.string(),
  answered_at: orDefault('answered_at', z.string().nullable(), null),
}) satisfies ResponseSchema<ChangeRequest>

/** A host the user allowed for one agent only, from a request or by hand. */
export const taskHostParams = z.object({
  id: z.string().trim().min(1).max(100),
  entry: z.string().trim().toLowerCase().max(260),
})
