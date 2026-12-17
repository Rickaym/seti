import { redactSecrets } from './scrub.js'

/**
 * What a running master's ssh says about its sessions and its end, read from its own lines after
 * the login, when no banner can come any more: counts and flags only, never a value.
 */
export interface MasterUsage {
  /** Sessions open now. */
  active: number
  /** Sessions it served. */
  served: number
  /** The server refused a session channel, as a host that takes one session per connection does. */
  sessionRefused: boolean
  /** The server, or the network, ended the connection; never the agent's `-O exit`. */
  serverEnded: boolean
  /** When its last session ended, in ms since the epoch; 0 before any. */
  lastSessionEnd: number
  /** Its channels' kinds by number, to tell a refused session from a refused forward. */
  channels: Record<number, string>
  /** Its last lines of the kinds below, reduced to ssh's fixed words, for the service journal. */
  tail: string[]
}

export const freshUsage = (): MasterUsage => ({
  active: 0,
  served: 0,
  sessionRefused: false,
  serverEnded: false,
  lastSessionEnd: 0,
  channels: {},
  tail: [],
})

/** The line ssh writes once the login is done, after which usage is read. */
export const AFTER_LOGIN = /^debug1: Entering interactive session\.$/

const NEW_CHANNEL = /^debug1: channel (\d+): new ([a-z-]+) \[/
const FREE_SESSION = /^debug1: channel (\d+): free: client-session,/
/** ssh's own words for a refused channel; anything after them is the server's, and dropped. */
const OPEN_FAILED =
  /^channel (\d+): open failed: (administratively prohibited|connect failed|unknown channel type|resource shortage):/
const EXIT_STATUS = /^debug1: Exit status -?\d+$/
/** ssh's own lines for a connection the server or the network ended, cut before any reason. */
const SERVER_ENDS = [
  /^Received disconnect from \S+ port \d+:\d+:/,
  /^Disconnected from \S+ port \d+$/,
  /^Connection to \S+ closed by remote host\.$/,
  /^Timeout, server \S+ not responding\.$/,
  /^client_loop: send disconnect:/,
]

const TAIL_LINES = 10
const TAIL_WIDTH = 200

/** A tail line: printable ASCII only, cut short, secrets redacted. */
const clean = (line: string) => redactSecrets(line.replace(/[^\x20-\x7e]/g, '').slice(0, TAIL_WIDTH))

const withTail = (usage: MasterUsage, line: string): MasterUsage => ({
  ...usage,
  tail: [...usage.tail, clean(line)].slice(-TAIL_LINES),
})

function channelLine(usage: MasterUsage, line: string): MasterUsage | null {
  const opened = NEW_CHANNEL.exec(line)
  if (opened !== null) {
    const [, number = '', kind = ''] = opened
    const channels = { ...usage.channels, [Number(number)]: kind }
    if (kind !== 'session') {
      return { ...usage, channels }
    }
    return withTail(
      { ...usage, channels, active: usage.active + 1, served: usage.served + 1 },
      `debug1: channel ${number}: new session`,
    )
  }
  const freed = FREE_SESSION.exec(line)
  if (freed !== null) {
    const ended = { ...usage, active: Math.max(0, usage.active - 1), lastSessionEnd: Date.now() }
    return withTail(ended, `debug1: channel ${freed[1] ?? ''}: free: client-session`)
  }
  const failed = OPEN_FAILED.exec(line)
  if (failed !== null) {
    const [, number = '', kind = ''] = failed
    const session = usage.channels[Number(number)] === 'session'
    const refused = session ? { ...usage, sessionRefused: true, served: Math.max(0, usage.served - 1) } : usage
    return withTail(refused, `channel ${number}: open failed: ${kind}`)
  }
  return null
}

/** The usage after one more line of the master's stderr, read only after the login. */
export function observe(usage: MasterUsage, line: string): MasterUsage {
  const channel = channelLine(usage, line)
  if (channel !== null) {
    return channel
  }
  const end = SERVER_ENDS.find((pattern) => pattern.test(line))
  if (end !== undefined) {
    return withTail({ ...usage, serverEnded: true }, end.exec(line)?.[0] ?? '')
  }
  return EXIT_STATUS.test(line) ? withTail(usage, line) : usage
}
