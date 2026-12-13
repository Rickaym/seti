import { randomUUID } from 'node:crypto'
import type { APIRequestContext, Page } from '@playwright/test'
import type { Envelope, Task } from '@seti/shared'
import { stopAndArchive } from './archive-agents.js'
import { editClaudeConfig } from './config-file.js'
import { TOOL_CALL_PROMPT } from './fake-permission.js'
import { apiData, expect, unique } from './fixtures.js'
import { removeMod } from './mod-fixtures.js'

/** The fixture mod whose adapter reads the made-up Relay service at relay.example.com. */
export const RELAY_MOD = 'relay-adapter'

/** The fixture mod that tries to read Slack's host and a server the user marked. */
export const OVERREACH_MOD = 'relay-overreach'

/** A send to a room of the Relay service, and one to the room whose reading names someone else. */
export const RELAY_NOTE = { room: 'room-1', text: 'Release 91 is live for everyone.' }
export const ANNOUNCEMENT = { room: 'room-9', text: 'Lunch is in the kitchen at noon.' }

/** A send to the room whose reading comes only after the request already shows it as written. */
export const SLOW_NOTE = { room: 'room-slow', text: 'Standup moves to ten tomorrow.' }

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
export const REFUSALS = [
  "Seti did not register the messaging adapter Team chat: chat.slack.com is Slack's, which Seti's own Slack adapter reads",
  'Seti did not register the messaging adapter Marked chat: marked.example.com is where a server you marked ' +
    'connects, and your choice for it wins',
]

const senders: string[] = []

/** Starts an agent with a plain first message and waits until its turn ends. */
export async function startIdleAgent(request: APIRequestContext): Promise<string> {
  const data = { title: unique('Sender'), prompt: 'Say hello', sandbox: false }
  const response = await request.post('/api/tasks', { data })
  expect(response.ok(), 'POST /api/tasks').toBe(true)
  const { id } = ((await response.json()) as Envelope<Task>).data
  senders.push(id)
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${id}`)).status).toBe('idle')
  return id
}

/** Asks the agent, already shown, to make a tool call, so its request arrives on an open page. */
export async function askToCall(request: APIRequestContext, id: string, tool: string, input: Record<string, unknown>) {
  const prompt = `Please ${TOOL_CALL_PROMPT}${JSON.stringify({ tool, input })}`
  const response = await request.post(`/api/tasks/${id}/messages`, { data: { prompt } })
  expect(response.ok(), 'POST /api/tasks/:id/messages').toBe(true)
}

export async function archiveStarted(request: APIRequestContext): Promise<void> {
  await stopAndArchive(request, senders.splice(0))
}

/**
 * Taps the answer that says no on a request card in the same moment it starts to say Updated, as
 * a finger already on its way would, and notes which button it tapped.
 */
export async function tapWhenUpdated(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const seen = new MutationObserver(() => {
      const mark = [...document.querySelectorAll('[data-testid="request-updated"]')].find((one) =>
        one.textContent.includes('Updated'),
      )
      const card = mark?.closest('[data-request-card]')
      const no = [...(card?.querySelectorAll('button') ?? [])].find((one) => /^(No|Deny)$/.test(one.textContent.trim()))
      if (no !== undefined) {
        seen.disconnect()
        const settling = card?.getAttribute('data-settling') === 'true' ? 'settling' : 'settled'
        no.click()
        document.documentElement.dataset.updatedTap = `${no.textContent.trim()} ${settling}`
      }
    })
    seen.observe(document, { subtree: true, childList: true, characterData: true })
  })
}
