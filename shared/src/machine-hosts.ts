/**
 * The hard refuse list: addresses no allowlist entry, default, credential or request lets an
 * agent's proxy connect to. Private networks are not on it; the allowlist decides those.
 */
export const MACHINE_CLASSES = [
  'unspecified',
  'loopback',
  'this_machine',
  'link_local',
  'metadata',
  'multicast',
  'reserved',
] as const
export type MachineClass = (typeof MACHINE_CLASSES)[number]

/** Why the sandbox refused a host: off the allowlist, or on the hard refuse list. */
export const REFUSED_REASONS = ['allowlist', 'machine'] as const
export type RefusedReason = (typeof REFUSED_REASONS)[number]

/** What every surface says when the hard refuse list stops a host. */
export const MACHINE_REFUSAL = "Seti never lets agents reach this machine's own services"

type Ipv6 = readonly number[]

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/

function ipv4(text: string): number | null {
  const match = IPV4.exec(text)
  if (match === null) {
    return null
  }
  const parts = match.slice(1).map(Number)
  return parts.every((part) => part <= 255) ? parts.reduce((sum, part) => sum * 256 + part, 0) : null
}

const hextets = (text: string): number[] | null => {
  if (text === '') {
    return []
  }
  const parts = text.split(':')
  return parts.every((part) => /^[0-9a-f]{1,4}$/.test(part)) ? parts.map((part) => parseInt(part, 16)) : null
}

/** The eight 16-bit groups of an IPv6 address, an embedded dotted IPv4 tail included. */
function ipv6(text: string): Ipv6 | null {
  const zone = text.indexOf('%')
  let body = (zone < 0 ? text : text.slice(0, zone)).toLowerCase()
  const tail = body.slice(body.lastIndexOf(':') + 1)
  if (tail.includes('.')) {
    const v4 = ipv4(tail)
    if (v4 === null) {
      return null
    }
    body = `${body.slice(0, -tail.length)}${(v4 >>> 16).toString(16)}:${(v4 & 0xffff).toString(16)}`
  }
  const halves = body.split('::')
  if (halves.length > 2) {
    return null
  }
  const head = hextets(halves[0] ?? '')
  const rest = halves.length === 2 ? hextets(halves[1] ?? '') : []
  if (head === null || rest === null) {
    return null
  }
  const missing = 8 - head.length - rest.length
  if (halves.length === 2 ? missing < 1 : missing !== 0) {
    return null
  }
  return [...head, ...Array<number>(missing).fill(0), ...rest]
}

/* eslint-disable sonarjs/no-hardcoded-ip -- the hard refuse list names these addresses */
const V4_RANGES: readonly [string, number, MachineClass][] = [
  ['0.0.0.0', 8, 'unspecified'],
  ['127.0.0.0', 8, 'loopback'],
  ['169.254.0.0', 16, 'link_local'],
  ['100.100.100.200', 32, 'metadata'],
  ['192.0.0.192', 32, 'metadata'],
  ['168.63.129.16', 32, 'metadata'],
  ['224.0.0.0', 4, 'multicast'],
  ['240.0.0.0', 4, 'reserved'],
]

const V6_METADATA = ['fd00:ec2::254', 'fd00:ec2::23', 'fd20:ce::254']
/* eslint-enable sonarjs/no-hardcoded-ip -- only the list above needs it */

const inV4 = (address: number, base: string, bits: number) => {
  const start = ipv4(base) ?? 0
  const size = 2 ** (32 - bits)
  return address >= start && address < start + size
}

function v4Class(address: number): MachineClass | null {
  return V4_RANGES.find(([base, bits]) => inV4(address, base, bits))?.[2] ?? null
}

const sameV6 = (a: Ipv6, b: Ipv6) => a.every((group, i) => group === b[i])

const MAPPED: Ipv6 = [0, 0, 0, 0, 0, 0xffff]
const NAT64: Ipv6 = [0x64, 0xff9b, 0, 0, 0, 0]
const COMPATIBLE: Ipv6 = [0, 0, 0, 0, 0, 0]

const NAT64_LOCAL: Ipv6 = [0x64, 0xff9b, 1]
const SIX_TO_FOUR = 0x2002
const TEREDO: Ipv6 = [0x2001, 0]

const joined = (high = 0, low = 0) => high * 0x10000 + low

/**
 * The IPv4 address an IPv6 one stands for: IPv4-mapped, NAT64 (well-known and local-use, the last
 * 32 bits), 6to4 (bits 16 to 47) or Teredo (the client, the last 32 bits inverted); else null.
 */
function embeddedV4(address: Ipv6): number | null {
  const prefix = address.slice(0, 6)
  if (sameV6(prefix, MAPPED) || sameV6(prefix, NAT64) || sameV6(address.slice(0, 3), NAT64_LOCAL)) {
    return joined(address[6], address[7])
  }
  if (address[0] === SIX_TO_FOUR) {
    return joined(address[1], address[2])
  }
  return sameV6(address.slice(0, 2), TEREDO) ? joined(0xffff - (address[6] ?? 0), 0xffff - (address[7] ?? 0)) : null
}

/** The IPv4 address, in dotted form, that an address is or embeds; null for other IPv6 addresses. */
export function embeddedIpv4(address: string): string | null {
  const ip = parsed(address)
  const v4 = ip === null ? null : asV4(ip)
  return v4 === null ? null : [24, 16, 8, 0].map((shift) => String(Math.floor(v4 / 2 ** shift) % 256)).join('.')
}

function v6Class(address: Ipv6): MachineClass | null {
  const [first = 0] = address
  if (address.every((group) => group === 0)) {
    return 'unspecified'
  }
  if (address.slice(0, 7).every((group) => group === 0) && address[7] === 1) {
    return 'loopback'
  }
  if (sameV6(address.slice(0, 6), COMPATIBLE)) {
    return 'reserved'
  }
  const v4 = embeddedV4(address)
  if (v4 !== null) {
    return v4Class(v4)
  }
  if ((first & 0xffc0) === 0xfe80) {
    return 'link_local'
  }
  if ((first & 0xff00) === 0xff00) {
    return 'multicast'
  }
  return V6_METADATA.some((each) => sameV6(address, ipv6(each) ?? [])) ? 'metadata' : null
}

type Parsed = { v: 4; ip: number } | { v: 6; ip: Ipv6 }

function parsed(address: string): Parsed | null {
  const bare = address.replace(/^\[|\]$/g, '')
  const v4 = ipv4(bare)
  if (v4 !== null) {
    return { v: 4, ip: v4 }
  }
  const v6 = bare.includes(':') ? ipv6(bare) : null
  return v6 === null ? null : { v: 6, ip: v6 }
}

/** The IPv4 an address is, directly or embedded in IPv6; null for other IPv6 addresses. */
const asV4 = (address: Parsed): number | null => (address.v === 4 ? address.ip : embeddedV4(address.ip))

function sameAddress(a: Parsed, b: Parsed): boolean {
  const [a4, b4] = [asV4(a), asV4(b)]
  if (a4 !== null || b4 !== null) {
    return a4 === b4
  }
  return a.v === 6 && b.v === 6 && sameV6(a.ip, b.ip)
}

/**
 * The address an IP literal names, in the form a browser's URL parser gives it, so 127.1,
 * 0x7f000001 and 2130706433 all read as 127.0.0.1; null for a name.
 */
export function ipLiteral(host: string): string | null {
  const bare = host.trim().toLowerCase().replace(/\.$/, '')
  if (bare.includes(':')) {
    return parsed(bare) === null ? null : bare.replace(/^\[|\]$/g, '')
  }
  if (!URL.canParse(`http://${bare}/`)) {
    return null
  }
  const hostname = new URL(`http://${bare}/`).hostname
  return ipv4(hostname) === null ? null : hostname
}

/**
 * Where an address falls on the hard refuse list, or null when it is not on it. `own` holds the
 * addresses of this machine's interfaces, which only the server reads.
 */
export function machineClass(address: string, own: readonly string[] = []): MachineClass | null {
  const ip = parsed(address)
  if (ip === null) {
    return null
  }
  const fixed = ip.v === 4 ? v4Class(ip.ip) : v6Class(ip.ip)
  if (fixed !== null) {
    return fixed
  }
  const mine = own.map(parsed).some((each) => each !== null && sameAddress(each, ip))
  return mine ? 'this_machine' : null
}

const LOCAL_NAME = /^(?:.+\.)?localhost$/

/**
 * Why no agent may reach a host, as its name says alone: localhost names and literal addresses on
 * the hard refuse list. A name that resolves to this machine is the server's to find.
 */
export function machineHostRefusal(host: string): string | null {
  const bare = host.trim().toLowerCase().replace(/\.$/, '')
  if (LOCAL_NAME.test(bare)) {
    return MACHINE_REFUSAL
  }
  const literal = ipLiteral(bare)
  return literal !== null && machineClass(literal) !== null ? MACHINE_REFUSAL : null
}

/** Whether an allowlist entry, `host` or `host:port`, names this machine by itself. */
export const namesMachine = (entry: string): boolean =>
  machineHostRefusal(entry.split(':').length === 2 ? entry.replace(/:\d{1,5}$/, '') : entry) !== null
