import { randomUUID } from 'node:crypto'
import type { APIRequestContext } from '@playwright/test'
import type { McpMark } from '@seti/shared'
import { apiData, expect } from './fixtures.js'
import { addHostServer, type HostServer, type ListedTool } from './host-mcp.js'

const TEXT = { type: 'string' }

/** A team chat server Seti does not know: one send, one read and one tool nothing explains. */
const CHAT_TOOLS: ListedTool[] = [
  {
    name: 'post_note',
    description: 'Posts a note to a room',
    inputSchema: { type: 'object', properties: { room: TEXT, body: TEXT } },
  },
  {
    name: 'list_rooms',
    description: 'Lists the rooms you are in',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
  },
  { name: 'tidy_up', description: 'Tidies the workspace', inputSchema: { type: 'object', properties: {} } },
]

/** A note to a room of the chat server. */
export const NOTE = { room: 'room-1', body: 'Release 91 is live for everyone.' }

/** Adds the chat server to the user's config, not yet treated as any service. */
export const addChatServer = (): HostServer => addHostServer(`e2e-chat-${randomUUID().slice(0, 8)}`, CHAT_TOOLS)

/** The name a tool of the server carries in a call. */
export const chatTool = (server: HostServer, tool: string) => `mcp__${server.name}__${tool}`

/** Treats the server as Slack, as the user would in MCP settings, naming the room and the body. */
export async function treatAsSlack(request: APIRequestContext, server: HostServer): Promise<void> {
  const tools = { send: ['post_note', 'tidy_up'], read: ['list_rooms'], thread: [], manage: [] }
  const data = { service: 'slack', tools, fields: { recipient: 'room', body: 'body' } }
  expect((await request.put(`/api/mcp/marks/${server.name}`, { data })).ok(), 'PUT /api/mcp/marks').toBe(true)
}

/** Probes until Seti lists the server's tools, so its row and Treat as show. */
export async function waitForChatTools(request: APIRequestContext, server: HostServer, timeout: number) {
  await expect
    .poll(
      async () => {
        server.ensure()
        await request.post('/api/capabilities/refresh', { data: {}, timeout })
        const marks = await apiData<McpMark[]>(request, '/mcp/marks')
        return marks.find((mark) => mark.name === server.name)?.offered.length ?? 0
      },
      { timeout: timeout * 2 },
    )
    .toBe(CHAT_TOOLS.length)
}

/** The server's mark as Seti reports it. */
export async function chatMark(request: APIRequestContext, server: HostServer): Promise<McpMark | undefined> {
  return (await apiData<McpMark[]>(request, '/mcp/marks')).find((mark) => mark.name === server.name)
}

/** Clears the mark and takes the server out of the user's config. */
export async function removeChatServer(request: APIRequestContext, server: HostServer): Promise<void> {
  await request.delete(`/api/mcp/marks/${server.name}`)
  await server.remove(request)
}
