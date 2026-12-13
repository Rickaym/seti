import { createHash } from 'node:crypto'
import { isRecord, type MarkChoice } from '@seti/shared'
import { readHostConfig } from './mcp-borrowed.js'
import { fingerprint, userStdioServers } from './mcp-host.js'
import { mcpToolPrefix } from './mcp-off-context.js'
import { mcpMarks, type MarkRow } from './store/mcp-host.js'

/** A server of the user scope of the user's own config that the user may mark, and its pin. */
export interface MarkEntry {
  name: string
  /** Whether it runs a command; the Slack client is one. */
  stdio: boolean
  fingerprint: string
}

/** What a remote entry's mark pins: its transport, its URL and the names of its headers. */
function remoteFingerprint(type: string, url: string, headers: unknown): string {
  const names = isRecord(headers) ? Object.keys(headers).toSorted((a, b) => a.localeCompare(b, 'en')) : []
  return createHash('sha256')
    .update(JSON.stringify(['remote', type, url, names]))
    .digest('hex')
}

/**
 * The servers of the user scope of the user's own config, by name: stdio ones pinned as Runs on
 * the host pins them, remote ones by URL. Project files and plugins never count: an agent can
 * write a folder's `.mcp.json`.
 */
export function markEntries(host: Record<string, unknown> = readHostConfig()): Map<string, MarkEntry> {
  const found = new Map<string, MarkEntry>()
  for (const entry of userStdioServers(host).values()) {
    found.set(entry.name, { name: entry.name, stdio: true, fingerprint: fingerprint(entry) })
  }
  const servers = isRecord(host.mcpServers) ? host.mcpServers : {}
  for (const [name, server] of Object.entries(servers)) {
    if (isRecord(server) && (server.type === 'http' || server.type === 'sse') && typeof server.url === 'string') {
      found.set(name, { name, stdio: false, fingerprint: remoteFingerprint(server.type, server.url, server.headers) })
    }
  }
  return found
}

/** The host a declared remote server connects to over https; null for any other server. */
export function remoteHost(entry: unknown): string | null {
  if (!isRecord(entry) || (entry.type !== 'http' && entry.type !== 'sse') || typeof entry.url !== 'string') {
    return null
  }
  try {
    const { protocol, hostname } = new URL(entry.url)
    return protocol === 'https:' ? hostname : null
  } catch {
    return null
  }
}

/** A server the user marked, whose entry still reads as when marked: its choice and https host. */
export interface MarkedServer {
  name: string
  service: MarkChoice
  host: string | null
}

/** The servers whose marks count now, each with the host it connects to when it is remote. */
export async function markedServers(host: Record<string, unknown> = readHostConfig()): Promise<MarkedServer[]> {
  const entries = markEntries(host)
  const servers = isRecord(host.mcpServers) ? host.mcpServers : {}
  return (await mcpMarks.all())
    .filter((row) => entries.get(row.name)?.fingerprint === row.fingerprint)
    .map((row) => ({ name: row.name, service: row.service, host: remoteHost(servers[row.name]) }))
}

/** The entry whose tool calls carry the server name of an MCP tool call. */
const entryOfServer = (server: string, entries: ReadonlyMap<string, MarkEntry>): MarkEntry | undefined =>
  [...entries.values()].find((entry) => mcpToolPrefix(entry.name) === `mcp__${server}__`)

/**
 * The user's mark of the server a tool call names, for its config entry as it reads now; null for
 * none. Its name never counts, and a changed command, argument, variable name or URL drops it.
 */
export async function currentMark(server: string, entries: ReadonlyMap<string, MarkEntry>): Promise<MarkRow | null> {
  const entry = entryOfServer(server, entries)
  if (entry === undefined) {
    return null
  }
  const mark = (await mcpMarks.all()).find((row) => row.name === entry.name)
  return mark?.fingerprint === entry.fingerprint ? mark : null
}
