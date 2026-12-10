import { randomUUID } from 'node:crypto'
import type { APIRequestContext, Locator, Page } from '@playwright/test'
import { seedIdleAgent } from './agent-chrome.js'
import { openAgentSettings } from './agent-settings.js'
import { expect } from './fixtures.js'

export const PROBE_TIMEOUT_MS = 60_000

/** A key-shaped value no page may show. */
export const QUERY_KEY = ['q7Hk29', 'xLmP4v', 'R8sT1w', 'Z6yB3n'].join('')

/** Two user servers, one with a plain query and one whose query carries a key, and an agent. */
export async function seedQueryServers(request: APIRequestContext) {
  const tag = randomUUID().slice(0, 8)
  const plain = `e2e-compact-${tag}`
  const keyed = `e2e-keyed-${tag}`
  for (const [name, query] of [
    [plain, 'mode=compact'],
    [keyed, `api_key=${QUERY_KEY}`],
  ] as const) {
    const url = `http://127.0.0.1:9/mcp?${query}`
    const added = await request.post('/api/mcp/servers', { data: { name, scope: 'user', transport: 'http', url } })
    expect(added.ok()).toBe(true)
  }
  await request.post('/api/capabilities/refresh', { data: {}, timeout: PROBE_TIMEOUT_MS })
  const id = await seedIdleAgent(`E2E query ${tag}`)
  const remove = async () => {
    for (const name of [plain, keyed]) {
      await request.delete(`/api/mcp/servers/${name}?scope=user`)
    }
    await request.post('/api/capabilities/refresh', { data: {}, timeout: PROBE_TIMEOUT_MS })
  }
  return { id, plain, keyed, remove }
}

/** The agent's MCP server rows, from its access list. */
export async function mcpRows(page: Page, id: string): Promise<Locator> {
  await page.goto(`/#agents/${id}`)
  await openAgentSettings(page, 'Access')
  await page.getByRole('button', { name: 'Edit access' }).click()
  return page.getByRole('dialog', { name: /^Access of / }).getByRole('region', { name: 'MCP servers' })
}
