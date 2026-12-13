import fs from 'node:fs'
import { DATABASE_URL, EA_URL, PORT, REDIS_URL } from './config.js'

const RANGE_FILE = '/proc/sys/net/ipv4/ip_local_port_range'
const RESERVED_FILE = '/proc/sys/net/ipv4/ip_local_reserved_ports'

/** A file's text, or null where it cannot be read. */
type Read = (file: string) => string | null

/** A test names the range as `low high`, since CI's database may itself sit on an ephemeral port. */
const readProc: Read = (file) => {
  const named = process.env.SETI_TEST_PORT_RANGE
  if (named !== undefined) {
    return file === RANGE_FILE ? named : ''
  }
  try {
    return fs.readFileSync(file, 'utf8')
  } catch {
    return null
  }
}

/** The TCP port a URL names, or null for a socket path, `off` or no port. */
function urlPort(url: string): number | null {
  if (!URL.canParse(url)) {
    return null
  }
  const parsed = new URL(url)
  if (parsed.searchParams.has('host') || parsed.hostname === '') {
    return null
  }
  return parsed.port === '' ? null : Number(parsed.port)
}

/** The ports an agent's listener must never be handed: Seti's, the EA's, PostgreSQL's and Redis's. */
function guarded(): Map<number, string> {
  const ports = new Map<number, string>([
    [5432, 'PostgreSQL'],
    [6379, 'Redis'],
  ])
  const database = urlPort(DATABASE_URL)
  const cache = REDIS_URL.startsWith('/') ? null : urlPort(REDIS_URL)
  for (const [port, name] of [
    [database, 'PostgreSQL'],
    [cache, 'Redis'],
    [urlPort(EA_URL), 'the EA'],
    [PORT, 'Seti'],
  ] as const) {
    if (port !== null && port > 0) {
      ports.set(port, name)
    }
  }
  return ports
}

/** Whether `port` is in a reserved list such as `8080,9000-9010`, which ephemeral ports skip. */
function reservedIn(list: string, port: number): boolean {
  return list
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '')
    .some((entry) => {
      const [low = Number.NaN, high = low] = entry.split('-').map(Number)
      return port >= low && port <= high
    })
}

/** This machine's ephemeral port range, or null where it cannot be read. */
export function ephemeralRange(read: Read = readProc): { low: number; high: number } | null {
  const [low, high] = read(RANGE_FILE)?.trim().split(/\s+/).map(Number) ?? []
  return low === undefined || high === undefined || Number.isNaN(low) || Number.isNaN(high) ? null : { low, high }
}

/**
 * Why Host network would let an agent's listener take the port of Seti, the EA, PostgreSQL or
 * Redis: listen(2) on an unbound socket picks a free port from this machine's ephemeral range
 * without any bind(2), so that range must not cover one of theirs unless it is reserved. Null
 * when it does not, or when the range cannot be read.
 */
export function ephemeralClash(read: Read = readProc): string | null {
  const range = ephemeralRange(read)
  if (range === null) {
    return null
  }
  const { low, high } = range
  const reserved = read(RESERVED_FILE) ?? ''
  const clash = [...guarded()].find(([port]) => port >= low && port <= high && !reservedIn(reserved, port))
  if (clash === undefined) {
    return null
  }
  const [port, name] = clash
  return (
    `Host network needs this machine's ephemeral port range (${String(low)}-${String(high)}) to leave out ` +
    `port ${String(port)}, which ${name} uses, or net.ipv4.ip_local_reserved_ports to hold it`
  )
}
