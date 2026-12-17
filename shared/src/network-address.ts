/** How a network host names where it is: one DNS name, one IP address, or a small block of them. */
export type NetworkAddressKind = 'name' | 'ip' | 'cidr'

/** A CIDR covers at most this many addresses, so a host with a port range stays a small target. */
const NETWORK_CIDR_MAX = 256

const IPV4_PART = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/
const HEX_GROUP = /^[0-9a-f]{1,4}$/
const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/
const DOTTED_NUMBERS = /^[\d.]+$/

function isIpv4(text: string): boolean {
  const parts = text.split('.')
  return parts.length === 4 && parts.every((part) => IPV4_PART.test(part))
}

/** The 16-bit groups an IPv6 address spells, a trailing IPv4 as two; null if it is not one. */
function ipv6Groups(text: string): number | null {
  const halves = text.split('::')
  if (halves.length > 2) {
    return null
  }
  const groups = halves.flatMap((half) => (half === '' ? [] : half.split(':')))
  const last = groups.at(-1) ?? ''
  const tail = last.includes('.') ? last : null
  const hex = tail === null ? groups : groups.slice(0, -1)
  if (!hex.every((group) => HEX_GROUP.test(group)) || (tail !== null && !isIpv4(tail))) {
    return null
  }
  const count = hex.length + (tail === null ? 0 : 2)
  const compressed = halves.length === 2
  return (compressed && count < 8) || (!compressed && count === 8) ? count : null
}

const isIpv6 = (text: string): boolean => text.includes(':') && ipv6Groups(text) !== null

const isIp = (text: string) => isIpv4(text) || isIpv6(text)

/** An exact DNS name: lower-case labels, no wildcard, not a number that looks like an address. */
function isName(text: string): boolean {
  if (text.length > 253 || DOTTED_NUMBERS.test(text)) {
    return false
  }
  const labels = text.split('.')
  return labels.length >= 1 && labels.every((label) => LABEL.test(label))
}

/** Why a CIDR is not one Seti takes, or null when it is. */
function cidrRefusal(text: string): string | null {
  const [address = '', prefixText = '', extra] = text.split('/')
  const prefix = Number(prefixText)
  if (extra !== undefined || !/^\d{1,3}$/.test(prefixText) || !isIp(address)) {
    return 'Give a block as an address and a prefix, such as 10.0.5.0/28'
  }
  const bits = isIpv4(address) ? 32 : 128
  if (prefix > bits) {
    return `An ${bits === 32 ? 'IPv4' : 'IPv6'} prefix is at most /${String(bits)}`
  }
  if (2 ** (bits - prefix) > NETWORK_CIDR_MAX) {
    return `A block covers at most ${String(NETWORK_CIDR_MAX)} addresses: /${bits === 32 ? '24' : '120'} or narrower`
  }
  return null
}

/** What an address names, or null with why it is not one Seti takes. */
export function networkAddress(
  raw: string,
): { kind: NetworkAddressKind; address: string } | { kind: null; refusal: string } {
  const address = raw.trim().toLowerCase().replace(/\.$/, '')
  if (address.includes('/')) {
    const refusal = cidrRefusal(address)
    return refusal === null ? { kind: 'cidr', address } : { kind: null, refusal }
  }
  if (isIp(address)) {
    return { kind: 'ip', address }
  }
  if (address.includes('*')) {
    return { kind: null, refusal: 'A network host names one exact host; wildcards are not taken' }
  }
  return isName(address)
    ? { kind: 'name', address }
    : { kind: null, refusal: 'Give a host name, an IP address, or a block such as 10.0.5.0/28' }
}
