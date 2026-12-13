import { z } from 'zod'
import { orDefault } from './lenient.js'
import type { ReachIsolation } from './reach.js'

/** Why the user gave an agent this machine's network: SIP or UDP, a service here, or other. */
export const OPEN_REASONS = ['non_http', 'host_service', 'other'] as const
export type OpenReason = (typeof OPEN_REASONS)[number]

/** Each reason as its chip and the agent's settings name it. */
export const OPEN_REASON_LABELS: Readonly<Record<OpenReason, string>> = {
  non_http: 'SIP or UDP',
  host_service: 'Service here',
  other: 'Other',
}

/** The bounds of the note Other carries. */
export const OPEN_NOTE_MIN = 10
export const OPEN_NOTE_MAX = 200

export const openReason = z.enum(OPEN_REASONS)

/** What the Host network switch says; files, keys and Seti's data stay hidden either way. */
export const HOST_NETWORK_HINT =
  "Off: its own network; only HTTP and HTTPS leave, through Seti's proxy. On: this machine's network, for " +
  'SIP, UDP and services here, but no chosen TCP ports, SSH hosts or Docker. Its files, keys and ' +
  "Seti's data stay hidden either way."

/** What turning it on gives the agent, shown before the user turns it on. */
export const HOST_NETWORK_CONSEQUENCE =
  "The agent shares this machine's network: it can reach services on this machine, the local network, any " +
  "host by protocols other than HTTP and, on a cloud server, this machine's cloud identity. Its HTTP still " +
  "goes through Seti's proxy and its allowlist, but nothing forces it to. Its home, keys, Seti and other " +
  'agents stay hidden.'

/** What the agent loses on Host network, said beside what it gains. */
export const HOST_NETWORK_LIMITS =
  "It cannot bind a chosen TCP port on this machine; a listener only gets a random port from the machine's " +
  'ephemeral range, so an agent that must serve a known port stays in the normal sandbox. It can bind UDP ' +
  'ports and listen on its own unix sockets. Its SSH hosts and Docker are off while it is on.'

/** The second question, asked when this machine may have a cloud identity. */
export const CLOUD_IDENTITY_ASK =
  'This machine looks like a cloud server, or its cloud metadata address did not refuse a connection, so on ' +
  "Host network this agent may use this machine's cloud identity, including every AWS role Seti assumes " +
  'with it.'

/** The fields an update turns Host network with: on with a reason, and a note for Other, or off. */
export const hostNetworkInput = {
  /** Runs its sandbox on this machine's network; turning it on needs a reason. Only the user. */
  host_network: z.boolean().optional(),
  /** Why Host network goes on; only with `host_network: true`. */
  open_reason: openReason.optional(),
  /** The note Other carries; only with that reason. */
  open_note: z.string().trim().min(OPEN_NOTE_MIN).max(OPEN_NOTE_MAX).optional(),
  /** Only true: the user's word that the agent may use this machine's cloud identity. */
  cloud_identity_ok: z.literal(true).optional(),
}

interface HostNetworkInput {
  sandbox?: boolean | undefined
  host_network?: boolean | undefined
  open_reason?: OpenReason | undefined
  open_note?: string | undefined
  cloud_identity_ok?: true | undefined
}

/** A reason goes with Host network going on, and only then; a note goes with Other alone. */
export function checkHostNetwork<T extends HostNetworkInput>(input: T, ctx: z.RefinementCtx<T>): void {
  const on = input.host_network === true
  const issue = (message: string, field: string) => {
    ctx.addIssue({ code: 'custom', message, path: [field] })
  }
  if (!on && (input.open_reason !== undefined || input.open_note !== undefined)) {
    issue('A reason goes only with turning Host network on', 'open_reason')
  }
  if (!on && input.cloud_identity_ok !== undefined) {
    issue('The cloud identity answer goes only with turning Host network on', 'cloud_identity_ok')
  }
  if (on && input.sandbox === false) {
    issue('Host network applies to the sandbox, which this change turns off', 'host_network')
  }
  if (on && input.open_reason === undefined) {
    issue('Say why the agent needs Host network', 'open_reason')
  }
  if ((input.open_reason === 'other') !== (input.open_note !== undefined)) {
    issue('Other needs a short note, and only Other takes one', 'open_note')
  }
}

/** Host network as every task carries it. */
export interface HostNetworkState {
  /** Its sandbox shares this machine's network (the open sandbox); off unless the user turns it on. */
  host_network: boolean
  /** Why the user turned Host network on; null while it is off. */
  open_reason: OpenReason | null
  /** The user's note for the reason Other; null otherwise. */
  open_note: string | null
  /** The user said yes to this agent using a cloud identity this machine may have. */
  cloud_identity_ok: boolean
}

/** The task response's Host network fields, read leniently. */
export const hostNetworkFields = {
  host_network: orDefault('host_network', z.boolean(), false),
  open_reason: orDefault<OpenReason | null>('open_reason', openReason.nullable(), null),
  open_note: orDefault<string | null>('open_note', z.string().nullable(), null),
  cloud_identity_ok: orDefault('cloud_identity_ok', z.boolean(), false),
}

/** Where the agent runs: its own network in the sandbox, this machine's in it, or no sandbox. */
export function isolationOf(task: { sandbox: boolean; host_network: boolean }, sandboxOn: boolean): ReachIsolation {
  if (!sandboxOn || !task.sandbox) {
    return 'none'
  }
  return task.host_network ? 'open' : 'closed'
}
