import fs from 'node:fs'
import path from 'node:path'
import {
  isRecord,
  provesHost,
  provesProgram,
  type CapabilitiesSnapshot,
  type MessagingProfile,
  type MessagingService,
} from '@seti/shared'
import { CLAUDE_HOME } from './config.js'
import { readHostConfig } from './mcp-borrowed.js'
import { hostedEntries, userStdioServers, type HostEntry } from './mcp-host.js'
import { mcpToolPrefix } from './mcp-off-context.js'
import { markedAs } from './mcp-slack-client.js'
import { MESSAGING_PROFILES } from './messaging/profiles.js'

export type { MessagingService } from '@seti/shared'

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

const proved = (test: (profile: MessagingProfile) => boolean): MessagingService | null =>
  MESSAGING_PROFILES.find(test)?.service ?? null

/** The service a server proves to be: by its remote host, the user's mark, or its program. */
async function identify(server: string, { host, home, hosted }: Facts): Promise<MessagingService | null> {
  const remote = remoteHost(userEntry(server, host) ?? pluginEntry(server, home))
  const byHost = proved((profile) => provesHost(profile.proof, remote))
  if (byHost !== null) {
    return byHost
  }
  const marked = await markedAs(server, userStdioServers(host))
  const byMark = proved((profile) => profile.proof.kind === 'marked' && profile.service === marked)
  if (byMark !== null) {
    return byMark
  }
  const bridge = (await hosted()).find((entry) => mcpToolPrefix(entry.name) === `mcp__${server}__`)
  const program = bridge === undefined ? '' : [bridge.command, ...bridge.args].join(' ')
  return proved((profile) => provesProgram(profile.proof, program))
}

/**
 * The messaging service a tool call's server is, by its identity rather than its name, as the
 * adapters' profiles prove it: Slack for a server the user's config or an installed plugin
 * declares at an https URL on slack.com, Gmail for one at Google's Gmail MCP host; a Slack
 * client for a stdio server of the user's own config the user marked as their Slack, pinned to
 * its entry; WhatsApp for a stdio server of the user's own config whose program is a WhatsApp
 * bridge and which the user switched on to run on the host, pinned to that program. Null for
 * any other.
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
