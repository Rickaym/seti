import type { APIRequestContext, Locator, Page } from '@playwright/test'
import type { CapabilitiesSnapshot, RecognisedAs } from '@seti/shared'
import { expect } from './fixtures.js'
import { addHostServer, type HostServer } from './host-mcp.js'
import { pinBridge } from './whatsapp-send.js'

const PROBE_TIMEOUT_MS = 60_000
const PROBING = /Starting Claude Code and waiting for MCP servers/

export const RECOGNISED_TIMEOUT_MS = PROBE_TIMEOUT_MS * 3

/** A WhatsApp bridge Seti recognises and a plain host server it does not, both probed. */
export async function recognisedServers(request: APIRequestContext): Promise<[HostServer, HostServer]> {
  const bridge = await pinBridge(request)
  const plain = addHostServer()
  await expect
    .poll(
      async () => {
        bridge.ensure()
        plain.ensure()
        const answer = await request.post('/api/capabilities/refresh', { data: {}, timeout: PROBE_TIMEOUT_MS })
        const { data } = (await answer.json()) as { data: CapabilitiesSnapshot }
        const of = (name: string): RecognisedAs | undefined =>
          data.servers.find((server) => server.name === name)?.recognised_as
        return [of(bridge.name), of(plain.name)]
      },
      { timeout: PROBE_TIMEOUT_MS * 2 },
    )
    .toEqual(['whatsapp', null])
  return [bridge, plain]
}

/** Settings, MCP servers once its probe has listed the servers. */
export async function openMcpSettings(page: Page): Promise<Locator> {
  await page.goto('/#settings/mcp')
  const main = page.getByRole('main')
  await expect(main.getByText(PROBING)).toBeHidden({ timeout: PROBE_TIMEOUT_MS })
  return main
}

/** The label of what Seti recognises the server in the named row as. */
export const recognisedTag = (main: Locator, name: string) =>
  main.getByRole('listitem').filter({ hasText: name }).getByTestId('mcp-recognised')

/** The bridge moves to Integrations while custom servers stay on the MCP page. */
export async function managedBridgeTag(page: Page, name: string) {
  const main = page.getByRole('main')
  await expect(recognisedTag(main, name)).toHaveCount(0)
  await page.route('**/api/whatsapp/whatsapp/health', async (route) =>
    route.fulfill({
      json: { data: { connected: true, paired: true, outdated: false, checked_at: new Date().toISOString() } },
    }),
  )
  await page.goto('/#settings/integrations')
  const card = page.getByRole('region', { name: 'WhatsApp', exact: true })
  await card.getByRole('button', { name: 'Manage WhatsApp' }).click()
  await card.getByRole('button', { name: 'Advanced' }).click()
  await expect(card.getByRole('strong').filter({ hasText: name })).toHaveText(name)
  await expect(card.getByText('Managed by Integrations', { exact: true })).toBeVisible()
  return card.getByTestId('mcp-recognised')
}
