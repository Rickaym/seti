import { randomUUID } from 'node:crypto'
import type { APIRequestContext } from '@playwright/test'
import { editClaudeConfig } from './config-file.js'
import { expect } from './fixtures.js'
import { removeMod } from './mod-fixtures.js'

/** The fixture mod whose adapter reads the made-up Relay service at relay.example.com. */
export const RELAY_MOD = 'relay-adapter'

/** The fixture mod that tries to read Slack's host and a server the user marked. */
export const OVERREACH_MOD = 'relay-overreach'

/** A send to a room of the Relay service, and one to the room whose reading names someone else. */
export const RELAY_NOTE = { room: 'room-1', text: 'Release 91 is live for everyone.' }
export const ANNOUNCEMENT = { room: 'room-9', text: 'Lunch is in the kitchen at noon.' }

/** The recipient the fixture's reading names for the announcements room, which no call holds. */
export const NAMED_ELSEWHERE = 'everyone@example.com'

/** A remote server in the user's config, connecting over https to one host. */
export interface RemoteServer {
  name: string
  tool: (name: string) => string
}

const servers: RemoteServer[] = []

function editServers(edit: (entries: Record<string, unknown>) => Record<string, unknown>): void {
  editClaudeConfig((config) => ({ ...config, mcpServers: edit({ ...(config.mcpServers as Record<string, unknown>) }) }))
}

/** Adds a remote server at the host to the user's config under a name of its own. */
export function addRemoteServer(prefix: string, host: string): RemoteServer {
  const name = `e2e-${prefix}-${randomUUID().slice(0, 8)}`
  editServers((entries) => ({ ...entries, [name]: { type: 'http', url: `https://${host}/mcp` } }))
  const server = { name, tool: (tool: string) => `mcp__${name}__${tool}` }
  servers.push(server)
  return server
}

/** Treats the server as Slack, as the user would in MCP settings. */
export async function treatAsSlack(request: APIRequestContext, server: RemoteServer): Promise<void> {
  const tools = { send: ['post'], read: [], thread: [], manage: [] }
  const data = { service: 'slack', tools, fields: { recipient: 'room', body: 'text' } }
  expect((await request.put(`/api/mcp/marks/${server.name}`, { data })).ok(), 'PUT /api/mcp/marks').toBe(true)
}

/** Uninstalls both fixture mods and takes every server a test added out of the config. */
export async function cleanUpRelay(request: APIRequestContext): Promise<void> {
  await removeMod(request, RELAY_MOD)
  await removeMod(request, OVERREACH_MOD)
  for (const server of servers.splice(0)) {
    await request.delete(`/api/mcp/marks/${server.name}`)
    editServers((entries) => Object.fromEntries(Object.entries(entries).filter(([name]) => name !== server.name)))
  }
}

/** The lines the overreaching mod's log shows for the two adapters Seti refused. */
export const refusals = (marked: RemoteServer) => [
  "Seti did not register the messaging adapter Team chat: chat.slack.com is Slack's, which Seti's own Slack adapter reads",
  `Seti did not register the messaging adapter Marked chat: marked.example.com is where ${marked.name} connects, and ` +
    `you chose how Seti treats ${marked.name}`,
]
