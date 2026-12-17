import { ipv4Bytes, ipv6Bytes, ipv6Text } from './ip-text.js'

/** How a network host names where it is: one DNS name, one IP address, or a small block of them. */
export type NetworkAddressKind = 'name' | 'ip' | 'cidr'

/** A CIDR covers at most this many addresses, so a host with a port range stays a small target. */
const NETWORK_CIDR_MAX = 256

const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/

/** A last label resolvers read as part of a number, so the name would be an address. */
const NUMERIC_LABEL = /^(\d+|0x[0-9a-z]*)$/

const FORMS = 'Give a host name, an IP address, or a block such as 10.0.5.0/28'

interface Ip {
  v4: boolean
  bytes: number[]
}

type Read<T> = T | { refusal: string } | null

const ipText = (ip: Ip) => (ip.v4 ? ip.bytes.join('.') : ipv6Text(ip.bytes))

const zeros = (bytes: readonly number[]) => bytes.every((byte) => byte === 0)

/**
 * One IP address in its one form: an IPv4-mapped IPv6 address is its IPv4 address, and an
 * IPv4-compatible one is refused. Null when the text is not an address.
 */
function ipOf(text: string): Read<{ ip: Ip }> {
  const v4 = ipv4Bytes(text)
  if (v4 !== null) {
    return { ip: { v4: true, bytes: v4 } }
  }
  const v6 = text.includes(':') ? ipv6Bytes(text) : null
  if (v6 === null) {
    return null
  }
  const head = zeros(v6.slice(0, 10))
  if (head && v6[10] === 0xff && v6[11] === 0xff) {
    return { ip: { v4: true, bytes: v6.slice(12) } }
  }
  const special = zeros(v6.slice(12, 15)) && (v6[15] ?? 0) <= 1
  if (head && zeros(v6.slice(10, 12)) && !special) {
    return { refusal: 'Give the IPv4 address itself, not an IPv4-compatible IPv6 address' }
  }
  return { ip: { v4: false, bytes: v6 } }
}

/** The block's own first address: every bit past the prefix cleared. */
const networkOf = (bytes: readonly number[], prefix: number) =>
  bytes.map((byte, i) => byte & (0xff << (8 - Math.min(8, Math.max(0, prefix - i * 8)))) & 0xff)

/** A block in its one form, its address its own network address; or why it is refused. */
function cidrOf(text: string): { address: string } | { refusal: string } {
  const [addressText = '', prefixText = '', extra] = text.split('/')
  const read = ipOf(addressText)
  if (extra !== undefined || !/^\d{1,3}$/.test(prefixText) || read === null) {
    return { refusal: 'Give a block as an address and a prefix, such as 10.0.5.0/28' }
  }
  if ('refusal' in read) {
    return read
  }
  const { ip } = read
  if (ip.v4 && addressText.includes(':')) {
    return { refusal: 'Give an IPv4 block in IPv4 form, such as 10.0.5.0/28' }
  }
  const bits = ip.bytes.length * 8
  const prefix = Number(prefixText)
  if (prefix > bits) {
    return { refusal: `An ${ip.v4 ? 'IPv4' : 'IPv6'} prefix is at most /${String(bits)}` }
  }
  if (2 ** (bits - prefix) > NETWORK_CIDR_MAX) {
    return {
      refusal: `A block covers at most ${String(NETWORK_CIDR_MAX)} addresses: /${ip.v4 ? '24' : '120'} or narrower`,
    }
  }
  const network = networkOf(ip.bytes, prefix)
  const block = `${ipText({ ...ip, bytes: network })}/${String(prefix)}`
  if (network.some((byte, i) => byte !== ip.bytes[i])) {
    return { refusal: `${text} is not the start of its block; give ${block}` }
  }
  return { address: block }
}

/** Why a name is not one exact DNS name Seti takes, or null when it is. */
function nameRefusal(text: string): string | null {
  if (text.includes('*')) {
    return 'A network host names one exact host; wildcards are not taken'
  }
  const labels = text.split('.')
  if (text.length > 253 || !labels.every((label) => LABEL.test(label))) {
    return FORMS
  }
  return NUMERIC_LABEL.test(labels.at(-1) ?? '')
    ? 'A name that ends in a number reads as an address; give the address itself'
    : null
}

/** What an address names, in its one stored form, or why Seti does not take it. */
export function networkAddress(
  raw: string,
): { kind: NetworkAddressKind; address: string } | { kind: null; refusal: string } {
  const text = raw.trim().toLowerCase().replace(/\.$/, '')
  if (text.includes('/')) {
    const block = cidrOf(text)
    return 'refusal' in block ? { kind: null, refusal: block.refusal } : { kind: 'cidr', address: block.address }
  }
  const read = ipOf(text)
  if (read !== null) {
    return 'refusal' in read ? { kind: null, refusal: read.refusal } : { kind: 'ip', address: ipText(read.ip) }
  }
  const refusal = nameRefusal(text)
  return refusal === null ? { kind: 'name', address: text } : { kind: null, refusal }
}
