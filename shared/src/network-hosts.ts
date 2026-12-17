import { z } from 'zod'
import { networkAddress, type NetworkAddressKind } from './network-address.js'

export const NETWORK_PROTOCOLS = ['tcp', 'udp'] as const
export type NetworkProtocol = (typeof NETWORK_PROTOCOLS)[number]

/** Ports one host may open per protocol: few for TCP, an RTP range's worth for UDP. */
const NETWORK_PORTS_MAX: Readonly<Record<NetworkProtocol, number>> = { tcp: 64, udp: 10_001 }

/** A port or a range of one protocol. */
export interface NetworkRule {
  protocol: NetworkProtocol
  from: number
  to: number
}

export const NETWORK_HOST_KINDS = [
  'postgres',
  'mysql',
  'redis',
  'mongodb',
  'smtp',
  'imap',
  'sip',
  'rtp',
  'turn',
  'dns',
  'custom',
] as const
export type NetworkHostKind = (typeof NETWORK_HOST_KINDS)[number]

const tcp = (from: number, to = from): NetworkRule => ({ protocol: 'tcp', from, to })
const udp = (from: number, to = from): NetworkRule => ({ protocol: 'udp', from, to })

/** What a kind pre-fills and the caution it shows; a kind grants nothing by itself. */
interface NetworkKindInfo {
  label: string
  rules: readonly NetworkRule[]
  caution: string
}

const RELAYS = 'Seti does not read this traffic, so it cannot stop the host from reaching further.'

export const NETWORK_KINDS: Readonly<Record<NetworkHostKind, NetworkKindInfo>> = {
  postgres: {
    label: 'Postgres',
    rules: [tcp(5432)],
    caution: 'Extensions such as postgres_fdw and dblink can reach other hosts from the server.',
  },
  mysql: { label: 'MySQL', rules: [tcp(3306)], caution: 'FEDERATED tables reach other servers from this one.' },
  redis: { label: 'Redis', rules: [tcp(6379)], caution: 'REPLICAOF and MIGRATE reach other servers from this one.' },
  mongodb: { label: 'MongoDB', rules: [tcp(27_017)], caution: RELAYS },
  smtp: { label: 'SMTP', rules: [tcp(587)], caution: 'Mail goes wherever this server relays.' },
  imap: { label: 'IMAP', rules: [tcp(993)], caution: RELAYS },
  sip: {
    label: 'SIP',
    rules: [udp(5060), tcp(5060), tcp(5061)],
    caution: 'With a SIP login the agent can place calls as that login; Seti does not limit what it dials.',
  },
  rtp: { label: 'RTP media', rules: [udp(10_000, 20_000)], caution: 'Media can go to any port of this range.' },
  turn: {
    label: 'STUN/TURN',
    rules: [udp(3478), tcp(3478), tcp(5349)],
    caution: 'A TURN server relays to any address it allows, so the agent can reach those through it.',
  },
  dns: {
    label: 'DNS',
    rules: [udp(53), tcp(53)],
    caution: 'A recursive resolver forwards queries anywhere, so data can leave in query names.',
  },
  custom: { label: 'Custom', rules: [], caution: RELAYS },
}

/** How many ports the rules of one protocol open. */
const portCount = (rules: readonly NetworkRule[], protocol: NetworkProtocol): number =>
  rules.filter((rule) => rule.protocol === protocol).reduce((sum, rule) => sum + rule.to - rule.from + 1, 0)

/** One protocol's ports as people write them: `5432, 10000-20000`. */
export function portsText(rules: readonly NetworkRule[], protocol: NetworkProtocol): string {
  return rules
    .filter((rule) => rule.protocol === protocol)
    .map((rule) => (rule.from === rule.to ? String(rule.from) : `${String(rule.from)}-${String(rule.to)}`))
    .join(', ')
}

/** The rules in one short line: `TCP 5432; UDP 10000-20000`. */
export const rulesText = (rules: readonly NetworkRule[]): string =>
  NETWORK_PROTOCOLS.filter((protocol) => portCount(rules, protocol) > 0)
    .map((protocol) => `${protocol.toUpperCase()} ${portsText(rules, protocol)}`)
    .join('; ')

const PORT = /^(\d{1,5})(?:\s*-\s*(\d{1,5}))?$/

/** One protocol's ports from text; an error names the part it cannot read. */
export function parsePorts(
  text: string,
  protocol: NetworkProtocol,
): { rules: NetworkRule[]; error?: never } | { error: string } {
  const parts = text
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '')
  const rules: NetworkRule[] = []
  for (const part of parts) {
    const match = PORT.exec(part)
    const from = Number(match?.[1])
    const to = Number(match?.[2] ?? match?.[1])
    if (match === null || from < 1 || to > 65_535 || from > to) {
      return { error: `${part} is not a port from 1 to 65535 or a range such as 10000-20000` }
    }
    rules.push({ protocol, from, to })
  }
  return { rules }
}

const rule = z.object({
  protocol: z.enum(NETWORK_PROTOCOLS),
  from: z.number().int().min(1).max(65_535),
  to: z.number().int().min(1).max(65_535),
})

const overlaps = (a: NetworkRule, b: NetworkRule) => a.protocol === b.protocol && a.from <= b.to && b.from <= a.to

/** Why a set of rules is refused, or null: ranges in order, no overlap, within each cap. */
export function rulesRefusal(rules: readonly NetworkRule[]): string | null {
  if (rules.length === 0) {
    return 'Give at least one TCP or UDP port'
  }
  if (rules.some((each) => each.from > each.to)) {
    return 'A range starts at its lower port'
  }
  if (rules.some((each, i) => rules.slice(i + 1).some((other) => overlaps(each, other)))) {
    return 'The ports of one protocol overlap'
  }
  if (rules.some((each) => each.protocol === 'tcp' && each.from <= 22 && each.to >= 22)) {
    return 'TCP port 22 is SSH: add the host in Settings, SSH, which keeps its keys pinned'
  }
  const over = NETWORK_PROTOCOLS.find((protocol) => portCount(rules, protocol) > NETWORK_PORTS_MAX[protocol])
  return over === undefined
    ? null
    : `A host opens at most ${String(NETWORK_PORTS_MAX[over])} ${over.toUpperCase()} ports`
}

const NETWORK_ALIAS = /^[A-Za-z0-9][\w.-]{0,62}$/

const networkHostAlias = z
  .string()
  .trim()
  .regex(NETWORK_ALIAS, 'Name the host with up to 63 letters, digits, dots, hyphens or underscores')

const hostFields = z.object({
  address: z.string().max(260),
  kind: z.enum(NETWORK_HOST_KINDS),
  rules: z.array(rule).max(16, 'At most 16 ports or ranges'),
  private: z.boolean().default(false),
})

type HostFields = z.output<typeof hostFields>

/** The address normalised and the rules checked and sorted; private applies to a name only. */
function checkedHost(body: HostFields, ctx: z.RefinementCtx): HostFields {
  const named = networkAddress(body.address)
  if (named.kind === null) {
    ctx.addIssue({ code: 'custom', message: named.refusal, path: ['address'] })
    return z.NEVER
  }
  const refusal = rulesRefusal(body.rules)
  if (refusal !== null) {
    ctx.addIssue({ code: 'custom', message: refusal, path: ['rules'] })
    return z.NEVER
  }
  const rules = body.rules.toSorted((a, b) =>
    a.protocol === b.protocol ? a.from - b.from : a.protocol.localeCompare(b.protocol),
  )
  return { ...body, address: named.address, rules, private: named.kind === 'name' && body.private }
}

/** A host's facts as the user sets them; its alias is set once, when the host is made. */
export const networkHostBody = hostFields.transform(checkedHost)
export type NetworkHostValues = z.output<typeof networkHostBody>

export const networkHostCreate = hostFields
  .extend({ alias: networkHostAlias })
  .transform(({ alias, ...body }, ctx) => ({ alias, ...checkedHost(body, ctx) }))

export const networkHostParams = z.object({ alias: networkHostAlias })

/** A network host as the settings page and the EA read it; it carries no secret. */
export interface NetworkHost {
  alias: string
  address: string
  address_kind: NetworkAddressKind
  kind: NetworkHostKind
  rules: NetworkRule[]
  /** A name host may connect to private addresses only with this on. */
  private: boolean
  default_enabled: boolean
  /** Credentials whose access set turns the host on for their agents. */
  sets: { id: string; name: string }[]
  created_at: string
  updated_at: string
}

export interface NetworkHostsStatus {
  hosts: NetworkHost[]
}

/** Where a host goes in one line, for access rows and audit: `db.example.com, TCP 5432`. */
export const networkHostDetail = (host: Pick<NetworkHost, 'address' | 'rules'>): string =>
  `${host.address}, ${rulesText(host.rules)}`
