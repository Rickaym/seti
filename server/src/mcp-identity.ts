import fs from 'node:fs'
import path from 'node:path'
import {
  isMarkedService,
  isModService,
  isRecord,
  provesHost,
  provesProgram,
  shadowNote,
  type CapabilitiesSnapshot,
  type MessagingAdapter,
  type MessagingProfile,
  type MessagingService,
} from '@seti/shared'
import { CLAUDE_HOME } from './config.js'
import { readHostConfig } from './mcp-borrowed.js'
import { hostedEntries, userStdioServers, type HostEntry } from './mcp-host.js'
import { currentMark, markEntries, remoteHost } from './mcp-mark-entries.js'
import { mcpToolPrefix } from './mcp-off-context.js'
import { markedAdapter } from './messaging/marked.js'
import { modServiceAt } from './messaging/mod-adapters.js'
import { MESSAGING_PROFILES } from './messaging/profiles.js'
import { messagingAdapter } from './messaging/registry.js'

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

/** Config entries from installed plugins. Read only as far as the caller needs. */
function* pluginServers(home: string, enabled?: Json): Generator<[string, unknown]> {
  const installed = readJson(path.join(home, 'plugins', 'installed_plugins.json'))
  const plugins = isRecord(installed) && isRecord(installed.plugins) ? installed.plugins : {}
  for (const [id, installs] of Object.entries(plugins)) {
    if (!Array.isArray(installs) || (enabled !== undefined && enabled[id] !== true)) {
      continue
    }
    const plugin = id.split('@')[0] ?? ''
    for (const entry of installs) {
      if (
        !isRecord(entry) ||
        typeof entry.installPath !== 'string' ||
        (enabled !== undefined && entry.scope !== 'user')
      ) {
        continue
      }
      const declared = serversOf(readJson(path.join(entry.installPath, '.mcp.json')))
      for (const [name, server] of Object.entries(declared)) {
        yield [`plugin:${plugin}:${name}`, server]
      }
    }
  }
}

/** User-enabled plugins before any agent has started. Excludes project installations. */
export function enabledPluginServers(home: string = CLAUDE_HOME) {
  const settings = readJson(path.join(home, 'settings.json'))
  const enabled = isRecord(settings) && isRecord(settings.enabledPlugins) ? settings.enabledPlugins : {}
  return [...pluginServers(home, enabled)]
}

/** The entry an installed plugin declares for a `plugin:<plugin>:<server>` server. */
function pluginEntry(server: string, home: string): unknown {
  for (const [name, entry] of pluginServers(home)) {
    if (mcpToolPrefix(name) === `mcp__${server}__`) {
      return entry
    }
  }
  return undefined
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

/** The https host a server of the user's config or an installed plugin connects to; else null. */
const remoteOf = (server: string, { host, home }: Facts) =>
  remoteHost(userEntry(server, host) ?? pluginEntry(server, home))

/** The service Seti itself proves a server is: by its remote host, else by its program. */
async function provedBySeti(server: string, facts: Facts, remote = remoteOf(server, facts)) {
  const { hosted } = facts
  const byHost = proved((profile) => provesHost(profile.proof, remote))
  if (byHost !== null) {
    return byHost
  }
  const bridge = (await hosted()).find((entry) => mcpToolPrefix(entry.name) === `mcp__${server}__`)
  const program = bridge === undefined ? '' : [bridge.command, ...bridge.args].join(' ')
  return proved((profile) => provesProgram(profile.proof, program))
}

/** The service the user's mark of a server stands for, for its entry as it reads now. */
async function markedAs(server: string, host: Json): Promise<MessagingService | null> {
  const mark = await currentMark(server, markEntries(host))
  if (mark === null) {
    return null
  }
  if (mark.service === 'slack-client' || isModService(mark.service)) {
    return mark.service
  }
  return `marked-${mark.service}`
}

/**
 * The service a server is: as Seti proves it, which no mark overrides; else by the user's mark,
 * which no mod overrides; else by the remote host a running mod's adapter names.
 */
async function identify(server: string, facts: Facts): Promise<MessagingService | null> {
  const remote = remoteOf(server, facts)
  return (await provedBySeti(server, facts, remote)) ?? (await markedAs(server, facts.host)) ?? modServiceAt(remote)
}

/**
 * The messaging service a tool call's server is, by its identity rather than its name, as the
 * adapters' profiles prove it: Slack for a server the user's config or an installed plugin
 * declares at an https URL on slack.com, Gmail for one at Google's Gmail MCP host; WhatsApp for a
 * stdio server of the user's own config whose program is a WhatsApp bridge and which the user
 * switched on to run on the host, pinned to that program. Only for a server none of those prove,
 * the user's mark of a server of their own config, pinned to its entry: a Slack client, a server
 * treated as Slack, mail or WhatsApp, or one treated as a mod's service. Only for a server none
 * of those cover, a running mod adapter's remote host. Null for any other.
 */
export async function messagingService(server: string, home: string = CLAUDE_HOME): Promise<MessagingService | null> {
  return identify(server, factsOf(home))
}

/** The service Seti itself proves a server is, any mark aside; for checks a mark cannot pass. */
export async function provedService(server: string, home: string = CLAUDE_HOME): Promise<MessagingService | null> {
  return provedBySeti(server, factsOf(home))
}

/**
 * The adapter of a server identified as this service: a built-in one from the registry, or one
 * built from the user's mark of the server as it reads now.
 */
export async function serviceAdapter(
  server: string,
  service: MessagingService | null,
): Promise<MessagingAdapter | null> {
  if (!isMarkedService(service)) {
    return messagingAdapter(service)
  }
  const mark = await currentMark(server, markEntries())
  return mark === null || mark.service === 'slack-client' || isModService(mark.service) || mark.tools === null
    ? null
    : markedAdapter(mark.service, mark.tools, mark.fields)
}

/**
 * A probe's servers, each with what Seti recognises it as by messagingService, null for none; a
 * project or local server of the probed folder is none, with a note when a user server shares its
 * name, since it runs in that server's place there.
 */
export async function withRecognised(
  snapshot: CapabilitiesSnapshot,
  home: string = CLAUDE_HOME,
): Promise<CapabilitiesSnapshot> {
  const facts = factsOf(home)
  const servers = await Promise.all(
    snapshot.servers.map(async (server) => {
      const found = await identify(mcpToolPrefix(server.name).slice('mcp__'.length, -'__'.length), facts)
      const folder = server.scope === 'project' || server.scope === 'local'
      if (!folder || found === null) {
        return { ...server, recognised_as: found }
      }
      return { ...server, recognised_as: null, recognised_note: shadowNote(found) }
    }),
  )
  return { ...snapshot, servers }
}
