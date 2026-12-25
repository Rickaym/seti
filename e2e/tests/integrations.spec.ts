import type { IntegrationStatus } from '@seti/shared'
import { expect, test } from './support/fixtures.js'

test('Integrations reuses Google sign-in setup and offers a local bridge command', async ({ page }) => {
  await page.route('**/api/plugins', async (route) =>
    route.fulfill({ json: { data: { installed: [], installed_error: null, defaults: [] } } }),
  )
  await page.goto('/#settings/integrations')
  const main = page.getByRole('main')
  await expect(main.getByRole('button', { name: 'Install Slack' })).toBeEnabled()
  await main.getByRole('button', { name: 'Add Gmail' }).click()
  const form = page.getByRole('dialog', { name: 'Add Gmail' })
  await expect(form.getByRole('textbox', { name: 'URL' })).toHaveValue('https://gmailmcp.googleapis.com/mcp/v1')
  await expect(form.getByRole('textbox', { name: 'Client ID' })).toBeVisible()
  await page.keyboard.press('Escape')
  const url = main.getByText('WHATSAPP_API_URL', { exact: true })
  await expect(url).toBeHidden()
  await main.getByText('Bridge setup', { exact: true }).click()
  await expect(url).toBeVisible()
  await expect(main.getByText('http://127.0.0.1:8080/api', { exact: true })).toBeVisible()
  await expect(main.getByText('WHATSAPP_BRIDGE_TOKEN', { exact: true })).toBeVisible()
  await main.getByRole('button', { name: 'Add WhatsApp' }).click()
  const bridge = page.getByRole('dialog', { name: 'Add WhatsApp' })
  await expect(bridge).toContainText('Keep the token out of this form')
  await expect(bridge.getByRole('textbox', { name: 'Command' })).toHaveValue('')
  await expect(bridge.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue('whatsapp')
})

test('Integrations distinguishes configured servers from enabled reply routes', async ({ page }) => {
  const status: IntegrationStatus = {
    provider: 'slack',
    servers: ['workspace'],
    host_required: [],
    replies: true,
    dms: true,
    groups: false,
    last_event_at: null,
  }
  await page.route('**/api/mcp/integration-status', async (route) => route.fulfill({ json: { data: [status] } }))
  await page.goto('/#settings/integrations')
  const card = page.getByRole('region', { name: 'Slack' })
  await expect(card).toContainText('Configured with workspace')
  await expect(card).toContainText('Replies on for direct messages')
  await expect(card.getByRole('button', { name: 'Install Slack' })).toHaveCount(0)
  await card.getByRole('button', { name: 'Manage replies' }).click()
  await expect(page).toHaveURL(/#settings\/channels$/u)
})

test('Gmail attachment access is opt-in and managed by the same mod', async ({ page }) => {
  await page.goto('/#settings/integrations')
  const card = page.getByRole('region', { name: 'Gmail', exact: true })
  const toggle = card.getByRole('button', { name: 'Gmail attachments' })
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await card.getByRole('link', { name: 'Gmail attachments' }).click()
  await expect(page).toHaveURL(/#settings\/mods\/gmail-attachments$/u)
})

test('WhatsApp checks the selected bridge only on request and clears its pairing code when closed', async ({
  page,
}) => {
  const status: IntegrationStatus = {
    provider: 'whatsapp',
    servers: ['team-chat'],
    host_required: [],
    replies: false,
    dms: false,
    groups: false,
    last_event_at: null,
  }
  await page.route('**/api/mcp/integration-status', async (route) => route.fulfill({ json: { data: [status] } }))
  let checks = 0
  const offline = { connected: false, paired: false, pairing: null, outdated: false }
  await page.route('**/api/whatsapp/team-chat/connection', async (route) => {
    checks += 1
    await route.fulfill({ json: { data: offline } })
  })
  await page.route('**/api/whatsapp/team-chat/reconnect', async (route) =>
    route.fulfill({
      json: { data: { ...offline, pairing: { code: '2@ref,test,invalid,code', expires: Date.now() + 60_000 } } },
    }),
  )
  await page.goto('/#settings/integrations')
  await page.getByText('Bridge setup', { exact: true }).click()
  await expect(page.getByText('WHATSAPP_BRIDGE_TOKEN', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Link or reconnect' }).click()
  const dialog = page.getByRole('dialog', { name: 'WhatsApp bridge' })
  await expect(dialog).toContainText('team-chat')
  expect(checks).toBe(0)
  await dialog.getByRole('button', { name: 'Check connection' }).click()
  await dialog.getByRole('button', { name: 'Request QR code' }).click()
  const code = page.getByRole('img', { name: 'WhatsApp pairing code' })
  await expect(code).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(code).toHaveCount(0)
})
