import fs from 'node:fs'
import path from 'node:path'
import { isRecord } from '@seti/shared'
import { CLAUDE_HOME } from './config.js'
import { readHostConfig } from './mcp-borrowed.js'
import { hostedEntries } from './mcp-host.js'
import { mcpToolPrefix } from './mcp-off-context.js'

/** A messaging service Seti can put a call of in plain words, known by where its server connects. */
export type MessagingService = 'slack' | 'whatsapp'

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

/** Whether a declared remote server connects to Slack itself: its URL's host is slack.com. */
function slackUrl(entry: unknown): boolean {
  if (!isRecord(entry) || (entry.type !== 'http' && entry.type !== 'sse') || typeof entry.url !== 'string') {
    return false
  }
  try {
    const { protocol, hostname } = new URL(entry.url)
    return protocol === 'https:' && (hostname === 'slack.com' || hostname.endsWith('.slack.com'))
  } catch {
    return false
  }
}

/**
 * The messaging service a tool call's server is, by its identity rather than its name: Slack for
 * a server the user's config or an installed plugin declares at an https URL on slack.com, and
 * WhatsApp for a stdio server of the user's own config whose program is a WhatsApp bridge and
 * which the user switched on to run on the host, pinned to that program. Null for any other.
 */
export async function messagingService(server: string, home: string = CLAUDE_HOME): Promise<MessagingService | null> {
  if (slackUrl(userEntry(server, readHostConfig()) ?? pluginEntry(server, home))) {
    return 'slack'
  }
  const hosted = await hostedEntries()
  const bridge = hosted.find((entry) => mcpToolPrefix(entry.name) === `mcp__${server}__`)
  const program = bridge === undefined ? '' : [bridge.command, ...bridge.args].join(' ')
  return /whatsapp/i.test(program) ? 'whatsapp' : null
}
