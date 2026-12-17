import { redactSecrets } from './scrub.js'

/**
 * What a running master's ssh says about its sessions and its end, read from its own lines after
 * the login, when no banner can come any more: counts and flags only, never a value.
 */
export interface MasterUsage {
  /** Sessions open now. */
  active: number
  /** Sessions it opened, the one opening now included, less any the server refused. */
  served: number
  /** Session channels it asked for, refused ones included; never goes down. */
  opened: number
  /**
   * How many sessions the server takes on one connection, once it showed it: it refused the next
   * session channel, or ended the connection as the next one opened or just after the last ended.
   * Null until then.
   */
  budget: number | null
  /** The server, or the network, ended the connection; never the agent's `-O exit`. */
  serverEnded: boolean
  /** When its last session opened and ended, in ms since the epoch; 0 before any. */
  lastSessionOpen: number
  lastSessionEnd: number
  /** Its channels' kinds by number, to tell a refused session from a refused forward. */
  channels: Record<number, string>
  /** Its last lines of the kinds below, reduced to ssh's fixed words, for the service journal. */
  tail: string[]
}

export const freshUsage = (): MasterUsage => ({
  active: 0,
  served: 0,
  opened: 0,
  budget: null,
  serverEnded: false,
  lastSessionOpen: 0,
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

/** A server that ends the connection this soon after a session opened or ended did so for it. */
const SESSION_EDGE_MS = 5000

const TAIL_LINES = 10
const TAIL_WIDTH = 200

/** A tail line: printable ASCII only, cut short, secrets redacted. */
const clean = (line: string) => redactSecrets(line.replace(/[^\x20-\x7e]/g, '').slice(0, TAIL_WIDTH))

const withTail = (usage: MasterUsage, line: string): MasterUsage => ({
  ...usage,
  tail: [...usage.tail, clean(line)].slice(-TAIL_LINES),
})

/** The budget a server's end of the connection shows: the sessions it took before the one opening. */
function budgetAtEnd(usage: MasterUsage, now: number): number | null {
  if (usage.active === 1 && usage.served >= 2 && now - usage.lastSessionOpen <= SESSION_EDGE_MS) {
    return usage.served - 1
  }
  if (usage.active === 0 && usage.served >= 1 && now - usage.lastSessionEnd <= SESSION_EDGE_MS) {
    return usage.served
  }
  return null
}

function channelLine(usage: MasterUsage, line: string, now: number): MasterUsage | null {
  const opened = NEW_CHANNEL.exec(line)
  if (opened !== null) {
    const [, number = '', kind = ''] = opened
    const channels = { ...usage.channels, [Number(number)]: kind }
    if (kind !== 'session') {
      return { ...usage, channels }
    }
    return withTail(
      {
        ...usage,
        channels,
        active: usage.active + 1,
        served: usage.served + 1,
        opened: usage.opened + 1,
        lastSessionOpen: now,
      },
      `debug1: channel ${number}: new session`,
    )
  }
  const freed = FREE_SESSION.exec(line)
  if (freed !== null) {
    const ended = { ...usage, active: Math.max(0, usage.active - 1), lastSessionEnd: now }
    return withTail(ended, `debug1: channel ${freed[1] ?? ''}: free: client-session`)
  }
  const failed = OPEN_FAILED.exec(line)
  if (failed !== null) {
    const [, number = '', kind = ''] = failed
    const session = usage.channels[Number(number)] === 'session'
    const served = Math.max(0, usage.served - 1)
    const refused = session ? { ...usage, served, budget: served >= 1 ? served : usage.budget } : usage
    return withTail(refused, `channel ${number}: open failed: ${kind}`)
  }
  return null
}

/** The usage after one more line of the master's stderr, read only after the login. */
export function observe(usage: MasterUsage, line: string, now = Date.now()): MasterUsage {
  const channel = channelLine(usage, line, now)
  if (channel !== null) {
    return channel
  }
  const end = SERVER_ENDS.find((pattern) => pattern.test(line))
  if (end !== undefined) {
    const budget = usage.serverEnded ? usage.budget : (budgetAtEnd(usage, now) ?? usage.budget)
    return withTail({ ...usage, serverEnded: true, budget }, end.exec(line)?.[0] ?? '')
  }
  return EXIT_STATUS.test(line) ? withTail(usage, line) : usage
}
