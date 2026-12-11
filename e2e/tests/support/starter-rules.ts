import { randomUUID } from 'node:crypto'
import type { APIRequestContext, Locator, Page } from '@playwright/test'
import { serverDisplayName, type PermissionPolicy, type StarterRuleSet } from '@seti/shared'
import { apiData, expect } from './fixtures.js'
import { addHostServer, type HostServer } from './host-mcp.js'

const PROBE_TIMEOUT_MS = 60_000

export const STARTER_TIMEOUT_MS = PROBE_TIMEOUT_MS * 3

/** A chat server's tools: one read, one send, one delete and one Seti cannot place. */
const CHAT_TOOLS = ['list_chats', 'send_message', 'delete_message', 'echo']

/** A chat server of the user's config whose tools a probe lists, offered a starter set. */
export async function chatServers(request: APIRequestContext, count: number): Promise<HostServer[]> {
  const servers = Array.from({ length: count }, () => addHostServer(`e2e-chat-${randomUUID().slice(0, 8)}`, CHAT_TOOLS))
  await expect
    .poll(
      async () => {
        for (const server of servers) {
          server.ensure()
        }
        await request.post('/api/capabilities/refresh', { data: {}, timeout: PROBE_TIMEOUT_MS })
        const offered = await apiData<StarterRuleSet[]>(request, '/permissions/starter-rules')
        return servers.every((server) => offered.some((set) => set.server === `mcp__${server.name}`))
      },
      { timeout: PROBE_TIMEOUT_MS * 2 },
    )
    .toBe(true)
  return servers
}

export const starterLabel = (server: HostServer) => serverDisplayName(server.name)

/** The starter set offered for the server on Settings, Permissions. */
export const starterSet = (page: Page, server: HostServer): Locator =>
  page.getByRole('main').getByRole('listitem', { name: `Starter rules for ${starterLabel(server)}` })

/** The global rules that name the server's tools, as "behavior rule". */
export async function rulesFor(request: APIRequestContext, server: HostServer): Promise<string[]> {
  const policy = await apiData<PermissionPolicy>(request, '/permissions')
  return policy.rules
    .filter((rule) => rule.rule.startsWith(`mcp__${server.name}__`))
    .map((rule) => `${rule.behavior} ${rule.rule}`)
}

/** Takes away the server, its rules, and any offer left, so no later spec sees one. */
export async function removeChatServers(request: APIRequestContext, servers: readonly HostServer[]): Promise<void> {
  const policy = await apiData<PermissionPolicy>(request, '/permissions')
  for (const server of servers) {
    for (const rule of policy.rules.filter((each) => each.rule.startsWith(`mcp__${server.name}__`))) {
      await request.delete(`/api/permissions/rules/${String(rule.id)}`)
    }
    await request.post('/api/permissions/starter-rules/decline', { data: { server: `mcp__${server.name}` } })
    await server.remove(request)
  }
}
