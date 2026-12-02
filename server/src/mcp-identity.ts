import fs from 'node:fs'
import path from 'node:path'
import { isRecord } from '@seti/shared'
import { CLAUDE_HOME } from './config.js'
import { readHostConfig } from './mcp-borrowed.js'
import { hostedEntries } from './mcp-host.js'
import { mcpToolPrefix } from './mcp-off-context.js'
import { isMarkedSlackClient } from './mcp-slack-client.js'

/**
 * A messaging service Seti can put a call of in plain words, known by where its server connects;
 * `slack-client` is a stdio Slack server the user marked as their own.
 */
export type MessagingService = 'slack' | 'slack-client' | 'whatsapp' | 'gmail'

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
  const remote = remoteService(remoteHost(userEntry(server, readHostConfig()) ?? pluginEntry(server, home)))
  if (remote !== null) {
    return remote
  }
  if (await isMarkedSlackClient(server)) {
    return 'slack-client'
  }
  const hosted = await hostedEntries()
  const bridge = hosted.find((entry) => mcpToolPrefix(entry.name) === `mcp__${server}__`)
  const program = bridge === undefined ? '' : [bridge.command, ...bridge.args].join(' ')
  return /whatsapp/i.test(program) ? 'whatsapp' : null
}
