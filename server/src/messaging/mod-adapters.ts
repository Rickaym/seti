import { hostAllowed, Registry, type ModMessagingAdapter, type ModMessagingCall, type ModService } from '@seti/shared'
import type { MarkedServer } from '../mcp-mark-entries.js'
import { MESSAGING_PROFILES } from './profiles.js'

/** A mod's reading of one call; whatever it returns, Seti checks before it shows any of it. */
export type ModReader = (call: ModMessagingCall) => Promise<unknown>

/** A messaging adapter a running mod registered: its declaration and the reading in its code. */
export interface ModAdapterEntry {
  service: ModService
  mod: string
  modName: string
  declared: ModMessagingAdapter
  read: ModReader
  /** The hosts its net.fetch and connection grants reach, where it could send what it reads. */
  reaches: readonly string[]
  /** Whether it holds chat.post, so agents could read what it writes. */
  posts: boolean
  /** Words again the requests of a call whose reading came after its card was shown. */
  late?: (tool: string, input: Record<string, unknown>) => Promise<void>
}

/** The mod adapters that run now, by service; each goes when its mod is turned off. */
export const modMessagingAdapters = new Registry<ModAdapterEntry>('messaging adapter', (entry) => entry.service)

/** A host pattern as a suffix test: `*.example.com` and `.example.com` cover subdomains. */
const suffixOf = (pattern: string) => (pattern.startsWith('*.') ? pattern.slice(1) : pattern)

/** Whether two host patterns can name the same host. */
function overlaps(a: string, b: string): boolean {
  const [x, y] = [suffixOf(a.toLowerCase()), suffixOf(b.toLowerCase())]
  const wildX = x.startsWith('.')
  const wildY = y.startsWith('.')
  if (!wildX && !wildY) {
    return x === y
  }
  return (wildY && x.endsWith(y)) || (wildX && y.endsWith(x))
}

const remoteHosts = (declared: ModMessagingAdapter): readonly string[] =>
  declared.proof.kind === 'remote' ? declared.proof.hosts : []

/** Why the mod may not claim a host: outside its grant, or Seti's, the user's or another mod's. */
function hostRefusal(
  host: string,
  entry: Pick<ModAdapterEntry, 'service'>,
  granted: readonly string[],
  marked: readonly Pick<MarkedServer, 'name' | 'host'>[],
): string | null {
  if (!granted.includes(host)) {
    return `${host} is not among the hosts its messaging.adapter capability was granted`
  }
  const builtIn = MESSAGING_PROFILES.find(
    (profile) => profile.proof.kind === 'remote' && profile.proof.hosts.some((one) => overlaps(host, one)),
  )
  if (builtIn !== undefined) {
    return `${host} is ${builtIn.label}'s, which Seti's own ${builtIn.label} adapter reads`
  }
  const mark = marked.find((server) => server.host !== null && hostAllowed([host], server.host))
  if (mark !== undefined) {
    return `${host} is where a server you marked connects, and your choice for it wins`
  }
  const other = modMessagingAdapters
    .list()
    .find((one) => one.service !== entry.service && remoteHosts(one.declared).some((theirs) => overlaps(host, theirs)))
  return other === undefined ? null : `${host} is read by the ${other.modName} mod's ${other.declared.label} adapter`
}

/**
 * Why a mod may not register this adapter, or null when it may. A mod's adapter is proved only by
 * a remote host within its grant or by the user's mark, never by a name or a program on the
 * host, and it never covers a host Seti's own adapters read, a server the user marked, or a host
 * another mod's adapter reads: Seti's and the user's choices win.
 */
export function modAdapterRefusal(
  entry: Pick<ModAdapterEntry, 'service' | 'declared'>,
  granted: readonly string[],
  marked: readonly Pick<MarkedServer, 'name' | 'host'>[],
): string | null {
  const kind: string = entry.declared.proof.kind
  if (kind !== 'remote' && kind !== 'marked') {
    return "A mod's messaging adapter is proved only by a remote host or by a server you treat as its service"
  }
  for (const host of remoteHosts(entry.declared)) {
    const refused = hostRefusal(host, entry, granted, marked)
    if (refused !== null) {
      return refused
    }
  }
  return null
}

/** The mod service a remote server's https host proves by a running adapter; null for none. */
export function modServiceAt(host: string | null): ModService | null {
  if (host === null || host === '') {
    return null
  }
  const found = modMessagingAdapters.list().find((entry) => hostAllowed(remoteHosts(entry.declared), host))
  return found?.service ?? null
}
