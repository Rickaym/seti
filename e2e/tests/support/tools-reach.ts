import type { APIRequestContext, Page } from '@playwright/test'
import { openAgentSettings } from './agent-settings.js'
import { expect, toasts, unique } from './fixtures.js'

/** A user MCP server the fake Claude Code loads, off by default; `broken` ones fail to connect. */
export async function offServer(request: APIRequestContext, kind: 'reach' | 'broken'): Promise<string> {
  const name = unique(`e2e-${kind}`)
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
  const added = await request.post('/api/mcp/servers', {
    data: { name, scope: 'user', transport: 'http', url: 'http://127.0.0.1:9/mcp' },
  })
  expect(added.ok(), 'POST /api/mcp/servers').toBe(true)
  expect((await request.put(`/api/mcp/defaults/${name}`, { data: { enabled: false } })).ok()).toBe(true)
  return name
}

export async function removeServer(request: APIRequestContext, name: string): Promise<void> {
  await request.delete(`/api/mcp/servers/${name}?scope=user`)
}

/** Turns the server on in the agent's access dialog, as the user does, and closes the dialog. */
export async function switchOn(page: Page, name: string, tap = false): Promise<void> {
  await openAgentSettings(page, 'Access')
  const edit = page.getByRole('button', { name: 'Edit access' })
  await (tap ? edit.tap() : edit.click())
  const access = page.getByRole('dialog', { name: /^Access of / })
  const server = access.getByRole('region', { name: 'MCP servers' }).getByRole('switch', { name })
  await expect(server).not.toBeChecked()
  await (tap ? server.tap() : server.click())
  await expect(toasts(page).filter({ hasText: 'Loads once the agent is idle' })).toBeVisible()
  await expect(server).toBeChecked()
  await page.keyboard.press('Escape')
}
