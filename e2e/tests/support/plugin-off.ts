import type { Locator, Page } from '@playwright/test'
import type { AccessItem, McpSessionState, TaskAccessInput, TaskAccessView } from '@seti/shared'
import { openAgentSettings } from './agent-settings.js'

export const PLUGIN = { id: 'acme-plugin', name: 'acme' }
export const PLUGIN_SERVER = 'plugin:acme:hub'
export const PLUGIN_OFF_REASON = 'The acme plugin is off for this agent.'

function pluginServer(session: McpSessionState): AccessItem {
  return {
    kind: 'mcp',
    id: PLUGIN_SERVER,
    name: PLUGIN_SERVER,
    detail: 'plugin',
    default_enabled: true,
    credential: null,
    override: null,
    enabled: true,
    jump_for: [],
    missing_key: [],
    session,
    unusable: null,
  }
}

/** A session without the server, as the plugin being off, or, `named` false, as before. */
export function missingSession(named = true): McpSessionState {
  const at = new Date().toISOString()
  return named
    ? { status: 'not_loaded', reason: PLUGIN_OFF_REASON, sign_in: 'none', at, plugin_off: PLUGIN }
    : { status: 'not_loaded', reason: 'Its plugin is not loaded for this agent.', sign_in: 'none', at }
}

/** Adds a plugin's server to the agent's access and records the changes asked for, unsent. */
export async function stubPluginServer(
  page: Page,
  taskId: string,
  session: McpSessionState,
): Promise<TaskAccessInput[]> {
  const asked: TaskAccessInput[] = []
  let view: TaskAccessView | null = null
  await page.route(`**/api/tasks/${taskId}/access`, async (route) => {
    if (route.request().method() === 'PUT') {
      asked.push(route.request().postDataJSON() as TaskAccessInput)
      await route.fulfill({ json: { data: view } })
      return
    }
    const headers = Object.entries(route.request().headers()).filter(([name]) => name !== 'if-none-match')
    const response = await route.fetch({ headers: Object.fromEntries(headers) })
    const body = (await response.json()) as { data: TaskAccessView }
    view = { ...body.data, items: [...body.data.items, pluginServer(session)] }
    await route.fulfill({ response, json: { ...body, data: view } })
  })
  return asked
}

/** Opens the agent's access list and returns the plugin server's row. */
export async function pluginServerRow(page: Page, taskId: string): Promise<Locator> {
  await page.goto(`/#agents/${taskId}`)
  await openAgentSettings(page, 'Access')
  await page.getByRole('button', { name: 'Edit access' }).click()
  return page
    .getByRole('dialog', { name: /^Access of / })
    .getByRole('region', { name: 'MCP servers' })
    .getByRole('listitem')
    .filter({ hasText: PLUGIN_SERVER })
}
