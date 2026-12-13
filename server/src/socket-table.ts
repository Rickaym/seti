import os from 'node:os'
import type { SocketClass, SocketProto } from '@seti/shared'
import type { SocketKey } from './store/socket-days.js'
import { METADATA } from './tcp-answers.js'

/** The tables of the kernel's sockets a sample reads, with the protocol each holds. */
export const SOCKET_TABLES: readonly { file: string; proto: SocketProto }[] = [
  { file: 'tcp', proto: 'tcp' },
  { file: 'tcp6', proto: 'tcp' },
  { file: 'udp', proto: 'udp' },
  { file: 'udp6', proto: 'udp' },
]

/** One socket of a table: its inode, state and the class and port of each end. */
export interface TableSocket {
  inode: string
  proto: SocketProto
  listening: boolean
  localPort: number
  /** The peer's class; null for a socket with no peer. */
  remote: { class: Exclude<SocketClass, 'bound'>; port: number } | null
}

const TCP_LISTEN = '0A'

/** An IPv6 address written with `::` as its eight groups in hex, as the tables decode to. */
function fullV6(address: string): string {
  const [head = '', tail = ''] = address.split('::')
  const left = head === '' ? [] : head.split(':')
  const right = tail === '' ? [] : tail.split(':')
  const groups = [...left, ...Array<string>(8 - left.length - right.length).fill('0'), ...right]
  return groups.map((group) => Number.parseInt(group, 16).toString(16)).join(':')
}

/** The cloud metadata addresses SBX-26 names, in the forms the tables decode to. */
const METADATA_V4 = new Set(METADATA.map((target) => target.host).filter((host) => !host.includes(':')))
const METADATA_V6 = new Set(METADATA.flatMap((target) => (target.host.includes(':') ? [fullV6(target.host)] : [])))

const littleEndian = os.endianness() === 'LE'

/** A 32-bit word of a table as its four bytes in network order. */
function wordBytes(hex: string): number[] {
  const bytes = [0, 2, 4, 6].map((at) => Number.parseInt(hex.slice(at, at + 2), 16))
  return littleEndian ? bytes.reverse() : bytes
}

const inRange = (value: number, low: number, high: number) => value >= low && value <= high

/** RFC 1918, link-local and shared (CGNAT) IPv4 ranges, by the first two bytes. */
const privateV4 = (a: number, b: number) =>
  a === 10 ||
  (a === 172 && inRange(b, 16, 31)) ||
  (a === 192 && b === 168) ||
  (a === 169 && b === 254) ||
  (a === 100 && inRange(b, 64, 127))

/** The class of an IPv4 address by its bytes; 0.0.0.0 reaches this machine. */
function classV4(bytes: readonly number[]): Exclude<SocketClass, 'bound'> {
  const [a = 0, b = 0] = bytes
  if (METADATA_V4.has(bytes.join('.'))) {
    return 'metadata'
  }
  if (a === 127 || bytes.every((byte) => byte === 0)) {
    return 'loopback'
  }
  return privateV4(a, b) ? 'private' : 'public'
}

/** The class of an IPv6 address by its sixteen bytes; a mapped IPv4 address goes by that. */
function classV6(bytes: readonly number[]): Exclude<SocketClass, 'bound'> {
  const groups = Array.from({ length: 8 }, (_, i) => ((bytes[2 * i] ?? 0) << 8) | (bytes[2 * i + 1] ?? 0))
  const head = groups.slice(0, 5).every((group) => group === 0)
  if (head && groups[5] === 0xffff) {
    return classV4(bytes.slice(12))
  }
  if (head && groups[5] === 0 && groups[6] === 0 && (groups[7] ?? 0) <= 1) {
    return 'loopback'
  }
  if (METADATA_V6.has(groups.map((group) => group.toString(16)).join(':'))) {
    return 'metadata'
  }
  const first = groups[0] ?? 0
  return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80 ? 'private' : 'public'
}

/** An address and port as a table prints them; null when the text is not one. */
function endOf(text: string): { class: Exclude<SocketClass, 'bound'>; port: number; zero: boolean } | null {
  const [hex = '', portHex = ''] = text.split(':')
  if (!/^[0-9A-F]{4}$/i.test(portHex) || !/^([0-9A-F]{8}|[0-9A-F]{32})$/i.test(hex)) {
    return null
  }
  const words = Array.from({ length: hex.length / 8 }, (_, i) => wordBytes(hex.slice(i * 8, i * 8 + 8)))
  const bytes = words.flat()
  const zero = /^0+$/.test(hex)
  return { class: bytes.length === 4 ? classV4(bytes) : classV6(bytes), port: Number.parseInt(portHex, 16), zero }
}

/** The sockets of one table's text, skipping its header and any line it cannot read. */
export function parseSocketTable(text: string, proto: SocketProto): TableSocket[] {
  return text
    .split('\n')
    .slice(1)
    .flatMap((line) => {
      const fields = line.trim().split(/\s+/)
      const local = endOf(fields[1] ?? '')
      const remote = endOf(fields[2] ?? '')
      const inode = fields[9] ?? ''
      if (local === null || remote === null || !/^[1-9]\d*$/.test(inode)) {
        return []
      }
      const listening = proto === 'tcp' && fields[3] === TCP_LISTEN
      const peer = remote.zero && remote.port === 0 ? null : { class: remote.class, port: remote.port }
      return [{ inode, proto, listening, localPort: local.port, remote: peer }]
    })
}

/** What one sample counts of an agent's sockets: classes and ports, never an address. */
export interface SampleScope {
  /** The socket inodes the agent's processes hold. */
  inodes: ReadonlySet<string>
  /** Its proxy's port on loopback, whose connections are its HTTP, counted by the proxy. */
  proxyPort: number | null
  /** This machine's ephemeral range: a UDP port bound in it is a client's, not one it serves. */
  ephemeral: { low: number; high: number } | null
}

/**
 * The distinct keys of the agent's sockets in the tables: TCP and UDP peers by class and port,
 * and UDP ports outside the ephemeral range it bound with no peer as `bound`. Listening TCP
 * sockets, the connections they accepted and those to its own proxy are left out.
 */
export function socketKeys(sockets: readonly TableSocket[], scope: SampleScope): SocketKey[] {
  const own = sockets.filter((socket) => scope.inodes.has(socket.inode))
  const served = new Set(own.filter((socket) => socket.listening).map((socket) => socket.localPort))
  const keys = new Map<string, SocketKey>()
  for (const socket of own) {
    const key = keyOf(socket, served, scope)
    if (key !== null) {
      keys.set(`${key.proto}:${key.class}:${String(key.port)}`, key)
    }
  }
  return [...keys.values()]
}

const inRangeOf = (port: number, range: SampleScope['ephemeral']) =>
  range !== null && port >= range.low && port <= range.high

function keyOf(socket: TableSocket, served: ReadonlySet<number>, scope: SampleScope): SocketKey | null {
  const { remote } = socket
  if (socket.listening || (socket.proto === 'tcp' && served.has(socket.localPort))) {
    return null
  }
  if (remote === null) {
    const serves = socket.proto === 'udp' && !inRangeOf(socket.localPort, scope.ephemeral)
    return serves ? { proto: 'udp', class: 'bound', port: socket.localPort } : null
  }
  if (socket.proto === 'tcp' && remote.class === 'loopback' && remote.port === scope.proxyPort) {
    return null
  }
  return { proto: socket.proto, class: remote.class, port: remote.port }
}
