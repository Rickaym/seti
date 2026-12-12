import fs from 'node:fs'
import path from 'node:path'
import { isRecord, provesProgram, type CapabilitiesSnapshot, type MessagingService } from '@seti/shared'
import { CLAUDE_HOME } from './config.js'
import { readHostConfig } from './mcp-borrowed.js'
import { hostedEntries, userStdioServers, type HostEntry } from './mcp-host.js'
import { mcpToolPrefix } from './mcp-off-context.js'
import { isMarkedSlackClient } from './mcp-slack-client.js'
import { MESSAGING_PROFILES } from './messaging/profiles.js'

export type { MessagingService } from '@seti/shared'

/** The host Google runs its Gmail MCP server on, as the connector catalogue declares it. */
export const GMAIL_HOST = 'gmailmcp.googleapis.com'

type Json = Record<string, unknown>

const readJson = (file: string): unknown => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

const serversOf = (config: unknown): Json => {
  if (!isRecord(config)) {
    return {}
  }
  return isRecord(config.mcpServers) ? config.mcpServers : config
}

/** The entry of a server the user's own config declares, by the name its tool calls carry. */
function userEntry(server: string, host: Json): unknown {
  const servers = serversOf({ mcpServers: host.mcpServers })
  return Object.entries(servers).find(([name]) => mcpToolPrefix(name) === `mcp__${server}__`)?.[1]
}

/** The entry an installed plugin declares for a `plugin:<plugin>:<server>` server. */
function pluginEntry(server: string, home: string): unknown {
  const installed = readJson(path.join(home, 'plugins', 'installed_plugins.json'))
  const plugins = isRecord(installed) && isRecord(installed.plugins) ? installed.plugins : {}
  for (const [id, installs] of Object.entries(plugins)) {
    const plugin = id.split('@')[0] ?? ''
    const roots = Array.isArray(installs) ? installs.flatMap((one) => (isRecord(one) ? [one.installPath] : [])) : []
    for (const root of roots.filter((one): one is string => typeof one === 'string')) {
      const declared = serversOf(readJson(path.join(root, '.mcp.json')))
      const found = Object.entries(declared).find(
        ([name]) => mcpToolPrefix(`plugin:${plugin}:${name}`) === `mcp__${server}__`,
      )
      if (found !== undefined) {
        return found[1]
      }
    }
  }
  return undefined
}

/** The host a declared remote server connects to over https; null for any other server. */
function remoteHost(entry: unknown): string | null {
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

/** The service a remote server's host proves it is: Slack on slack.com, Gmail on Google's host. */
function remoteService(host: string | null): MessagingService | null {
  if (host === 'slack.com' || host?.endsWith('.slack.com') === true) {
    return 'slack'
  }
  return host === GMAIL_HOST ? 'gmail' : null
}

/** What identifying a server reads: the host's config, the Claude home and the hosted servers. */
interface Facts {
  host: Json
  home: string
  hosted: () => Promise<HostEntry[]>
}

const factsOf = (home: string): Facts => {
  const host = readHostConfig()
  return { host, home, hosted: async () => hostedEntries(userStdioServers(host)) }
}

async function identify(server: string, { host, home, hosted }: Facts): Promise<MessagingService | null> {
  const remote = remoteService(remoteHost(userEntry(server, host) ?? pluginEntry(server, home)))
  if (remote !== null) {
    return remote
  }
  if (await isMarkedSlackClient(server, userStdioServers(host))) {
    return 'slack-client'
  }
  const bridge = (await hosted()).find((entry) => mcpToolPrefix(entry.name) === `mcp__${server}__`)
  const program = bridge === undefined ? '' : [bridge.command, ...bridge.args].join(' ')
  return MESSAGING_PROFILES.find((profile) => provesProgram(profile.proof, program))?.service ?? null
}

/**
 * The messaging service a tool call's server is, by its identity rather than its name: Slack for
 * a server the user's config or an installed plugin declares at an https URL on slack.com, Gmail
 * for one at Google's Gmail MCP host, and
 * WhatsApp for a stdio server of the user's own config whose program is a WhatsApp bridge and
 * which the user switched on to run on the host, pinned to that program. A Slack client for a
 * stdio server of the user's own config the user marked as their Slack, pinned to its entry. Null
 * for any other.
 */
export async function messagingService(server: string, home: string = CLAUDE_HOME): Promise<MessagingService | null> {
  return identify(server, factsOf(home))
}

/** A probe's servers, each with what Seti recognises it as by messagingService; null for none. */
export async function withRecognised(
  snapshot: CapabilitiesSnapshot,
  home: string = CLAUDE_HOME,
): Promise<CapabilitiesSnapshot> {
  const facts = factsOf(home)
  const servers = await Promise.all(
    snapshot.servers.map(async (server) => ({
      ...server,
      recognised_as: await identify(mcpToolPrefix(server.name).slice('mcp__'.length, -'__'.length), facts),
    })),
  )
  return { ...snapshot, servers }
}
