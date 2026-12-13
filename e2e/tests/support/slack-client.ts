import { createHash, randomUUID } from 'node:crypto'
import type { APIRequestContext } from '@playwright/test'
import { openSeedDb } from './db.js'
import { addHostServer, type HostServer } from './host-mcp.js'
import { seedSlackNames } from './slack-names.js'

/** The tools slack-mcp-server offers, which Treat as looks for to offer the Slack client. */
const CLIENT_TOOLS = [
  'channels_list',
  'conversations_history',
  'conversations_replies',
  'conversations_add_message',
  'reactions_add',
  'reactions_remove',
]

/** The channel the user's Slack server posts to, by the id Seti learned for its name. */
export const TEAM_CORE = 'C0E2ETEAMCR'

/** A stdio server of the user's config that offers slack-mcp-server's tools, not yet marked. */
export function addSlackClient(): HostServer {
  return addHostServer(`e2e-slack-${randomUUID().slice(0, 8)}`, CLIENT_TOOLS)
}

/** The pin Seti keeps for a marked entry: its program, arguments, variable names and folder. */
const pinOf = (server: HostServer) =>
  createHash('sha256')
    .update(JSON.stringify([process.execPath, server.args, [], null]))
    .digest('hex')

/** A Slack server the user marked as theirs, as if they had treated it as their Slack client. */
export async function markedSlackClient(): Promise<HostServer> {
  await seedSlackNames({ [TEAM_CORE]: 'team-core' })
  const server = addSlackClient()
  const db = openSeedDb()
  try {
    await db.run(
      "INSERT INTO mcp_mark (name, fingerprint, service, marked_at) VALUES (?, ?, 'slack-client', ?)",
      server.name,
      pinOf(server),
      new Date().toISOString(),
    )
  } finally {
    await db.close()
  }
  return server
}

/** The name a tool of the server carries in a call. */
export const clientTool = (server: HostServer, tool: string) => `mcp__${server.name}__${tool}`

/** Clears the mark and takes the server out of the user's config. */
export async function removeSlackClient(request: APIRequestContext, server: HostServer): Promise<void> {
  await request.delete(`/api/mcp/marks/${server.name}`)
  await server.remove(request)
}
