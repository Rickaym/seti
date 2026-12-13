import fs from 'node:fs'
import path from 'node:path'
import {
  isMarkedService,
  isRecord,
  provesHost,
  provesProgram,
  type CapabilitiesSnapshot,
  type MessagingAdapter,
  type MessagingProfile,
  type MessagingService,
} from '@seti/shared'
import { capabilityCache } from './capabilities.js'
import { CLAUDE_HOME } from './config.js'
import { readHostConfig } from './mcp-borrowed.js'
import { hostedEntries, userStdioServers, type HostEntry } from './mcp-host.js'
import { currentMark, markEntries } from './mcp-mark-entries.js'
import { mcpToolPrefix } from './mcp-off-context.js'
import { markedAdapter } from './messaging/marked.js'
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

/** What identifying a server reads: the host's config, the Claude home, hosted servers and probes. */
interface Facts {
  host: Json
  home: string
  hosted: () => Promise<HostEntry[]>
  snapshots: () => readonly CapabilitiesSnapshot[]
}

const factsOf = (home: string): Facts => {
  const host = readHostConfig()
  return { host, home, hosted: async () => hostedEntries(userStdioServers(host)), snapshots: capabilityCache.all }
}

/**
 * Whether a local-scope entry of any folder, or a project or local server a probe found, has the
 * server's name. Claude Code runs such an entry in place of the user's own in that folder, so
 * neither the user's entry, its proof nor its mark says what the server is.
 */
function shadowed(server: string, { host, snapshots }: Facts): boolean {
  const named = (name: string) => mcpToolPrefix(name) === `mcp__${server}__`
  const projects = isRecord(host.projects) ? Object.values(host.projects) : []
  const local = projects.some(
    (project) => isRecord(project) && isRecord(project.mcpServers) && Object.keys(project.mcpServers).some(named),
  )
  const probed = snapshots().some((snapshot) =>
    snapshot.servers.some((one) => (one.scope === 'project' || one.scope === 'local') && named(one.name)),
  )
  return local || probed
}

const proved = (test: (profile: MessagingProfile) => boolean): MessagingService | null =>
  MESSAGING_PROFILES.find(test)?.service ?? null

/** The service Seti itself proves a server is: by its remote host, else by its program. */
async function provedBySeti(server: string, { host, home, hosted }: Facts): Promise<MessagingService | null> {
  const remote = remoteHost(userEntry(server, host) ?? pluginEntry(server, home))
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
  return mark.service === 'slack-client' ? 'slack-client' : `marked-${mark.service}`
}

/**
 * The service a server is: as Seti proves it, which no mark overrides, else by the user's mark;
 * none for a name a folder's own entry can take over.
 */
async function identify(server: string, facts: Facts): Promise<MessagingService | null> {
  if (shadowed(server, facts)) {
    return null
  }
  return (await provedBySeti(server, facts)) ?? (await markedAs(server, facts.host))
}

/**
 * The messaging service a tool call's server is, by its identity rather than its name, as the
 * adapters' profiles prove it: Slack for a server the user's config or an installed plugin
 * declares at an https URL on slack.com, Gmail for one at Google's Gmail MCP host; WhatsApp for a
 * stdio server of the user's own config whose program is a WhatsApp bridge and which the user
 * switched on to run on the host, pinned to that program. Only for a server none of those prove,
 * the user's mark of a server of their own config, pinned to its entry: a Slack client, or a
 * server treated as Slack, mail or WhatsApp. Null for any other.
 */
export async function messagingService(server: string, home: string = CLAUDE_HOME): Promise<MessagingService | null> {
  return identify(server, factsOf(home))
}

/** The service Seti itself proves a server is, any mark aside; for checks a mark cannot pass. */
export async function provedService(server: string, home: string = CLAUDE_HOME): Promise<MessagingService | null> {
  const facts = factsOf(home)
  return shadowed(server, facts) ? null : provedBySeti(server, facts)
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
  return mark === null || mark.service === 'slack-client' || mark.tools === null
    ? null
    : markedAdapter(mark.service, mark.tools, mark.fields)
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
