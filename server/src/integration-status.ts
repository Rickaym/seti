import { isRecord, provesHost, provesProgram, type IntegrationStatus } from '@seti/shared'
import { readHostConfig } from './mcp-borrowed.js'
import { hostStates, userStdioServers } from './mcp-host.js'
import { enabledPluginServers } from './mcp-identity.js'
import { markEntries, remoteHost } from './mcp-mark-entries.js'
import { markedSlackClients } from './mcp-marks.js'
import { GMAIL_PROFILE, SLACK_PROFILE, WHATSAPP_PROFILE } from './messaging/profiles.js'
import { threadFollows } from './store/threads.js'

/** Check user config even before the first probe. Local project servers cannot grant host access. */
export async function integrationStatus(): Promise<IntegrationStatus[]> {
  const host = readHostConfig()
  const entries = userStdioServers(host)
  const [ways, seen, states, clients] = await Promise.all([
    threadFollows.ways(),
    threadFollows.lastInbound(),
    hostStates(entries),
    markedSlackClients(markEntries(host)),
  ])
  const remotes = new Map(enabledPluginServers())
  if (isRecord(host.mcpServers)) {
    for (const [name, entry] of Object.entries(host.mcpServers)) {
      remotes.set(name, entry)
    }
  }
  const servers = (service: 'gmail' | 'slack') => {
    const profile = service === 'gmail' ? GMAIL_PROFILE : SLACK_PROFILE
    return [...remotes].filter(([, entry]) => provesHost(profile.proof, remoteHost(entry))).map(([name]) => name)
  }
  const bridges = [...entries.values()]
    .filter((entry) => provesProgram(WHATSAPP_PROFILE.proof, [entry.command, ...entry.args].join(' ')))
    .map(({ name }) => name)
  return [
    {
      provider: 'gmail',
      servers: servers('gmail'),
      host_required: [],
      replies: ways.mail,
      groups: false,
      dms: false,
      last_event_at: seen.gmail,
    },
    {
      provider: 'slack',
      servers: [...servers('slack'), ...clients],
      host_required: [],
      replies: ways.slack_replies || ways.slack_dms,
      groups: ways.slack_replies,
      dms: ways.slack_dms,
      last_event_at: seen.slack,
    },
    {
      provider: 'whatsapp',
      servers: bridges.filter((name) => states.get(name) === 'on'),
      host_required: bridges.filter((name) => states.get(name) !== 'on'),
      replies: ways.whatsapp_groups || ways.whatsapp_chats,
      groups: ways.whatsapp_groups,
      dms: ways.whatsapp_chats,
      last_event_at: seen.whatsapp,
    },
  ]
}
