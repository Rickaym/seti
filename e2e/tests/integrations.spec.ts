import type { IntegrationStatus } from '@seti/shared'
import { expect, test } from './support/fixtures.js'

test.beforeEach(async ({ page }) => {
  await page.route('**/api/whatsapp/whatsapp/health', async (route) =>
    route.fulfill({
      json: { data: { connected: true, paired: true, outdated: false, checked_at: new Date().toISOString() } },
    }),
  )
})

test('Integrations reuses Google sign-in setup and offers a local bridge command', async ({ page }) => {
  await page.route('**/api/plugins', async (route) =>
    route.fulfill({ json: { data: { installed: [], installed_error: null, defaults: [] } } }),
  )
  await page.goto('/#settings/integrations')
  const main = page.getByRole('main')
  await expect(main.getByRole('button', { name: 'Install Slack' })).toBeEnabled()
  await main.getByRole('button', { name: 'Connect Gmail' }).click()
  const form = page.getByRole('dialog', { name: 'Connect Gmail' })
  await expect(form.getByRole('textbox', { name: 'URL' })).toHaveCount(0)
  await expect(form.getByRole('textbox', { name: 'Client ID' })).toBeVisible()
  await page.keyboard.press('Escape')
  const url = main.getByText('WHATSAPP_API_URL', { exact: true })
  await expect(url).toBeHidden()
  await main.getByText('Bridge setup', { exact: true }).click()
  await expect(url).toBeVisible()
  await expect(main.getByText('http://127.0.0.1:8080/api', { exact: true })).toBeVisible()
  await expect(main.getByText('WHATSAPP_BRIDGE_TOKEN', { exact: true })).toBeVisible()
  await main.getByRole('button', { name: 'Connect WhatsApp' }).click()
  const bridge = page.getByRole('dialog', { name: 'Connect WhatsApp' })
  await expect(bridge).toContainText('Keep the token out of this form')
  await expect(bridge.getByRole('textbox', { name: 'Command' })).toHaveValue('')
  await expect(bridge.getByRole('textbox', { name: 'Name', exact: true })).toHaveCount(0)
})

test('Integrations distinguishes configured servers from enabled reply routes', async ({ page }) => {
  const status: IntegrationStatus = {
    provider: 'slack',
    servers: ['workspace'],
    host_required: [],
    following: 3,
    replies: true,
    dms: true,
    groups: false,
    last_event_at: null,
  }
  await page.route('**/api/mcp/integration-status', async (route) => route.fulfill({ json: { data: [status] } }))
  await page.goto('/#settings/integrations')
  const card = page.getByRole('region', { name: 'Slack' })
  await expect(card).toContainText('workspace')
  await expect(card).toContainText('Incoming: Direct messages')
  await expect(card.getByRole('button', { name: 'Install Slack' })).toHaveCount(0)
  await card.getByRole('button', { name: 'Manage Slack' }).click()
  const tabs = card.getByRole('group', { name: 'Manage integration' })
  await expect(tabs.getByRole('button')).toHaveText(['Account', 'Incoming messages', 'Advanced'])
  await tabs.getByRole('button', { name: 'Incoming messages' }).click()
  await expect(card).toContainText('Sending permissions stay the same')
  await expect(card).toContainText('3 active follows')
  await expect(card).toContainText('Connect a Slack events webhook')
  await expect(page).toHaveURL(/#settings\/integrations$/u)
})

test('Gmail attachment access is opt-in and managed by the same mod', async ({ page }) => {
  await page.route('**/api/mcp/integration-status', async (route) =>
    route.fulfill({
      json: {
        data: [
          {
            provider: 'gmail',
            servers: ['gmail'],
            host_required: [],
            following: 2,
            replies: true,
            dms: false,
            groups: false,
            last_event_at: null,
          },
        ],
      },
    }),
  )
  await page.route('**/api/capabilities', async (route) =>
    route.fulfill({
      json: {
        data: {
          probed_at: new Date().toISOString(),
          servers: [
            {
              name: 'gmail',
              scope: 'user',
              recognised_as: 'gmail',
              transport: { type: 'http' },
              status: 'needs-auth',
              sign_in: 'required',
              tools: [],
            },
          ],
        },
      },
    }),
  )
  let returnTo = ''
  await page.route('**/api/mcp/gmail/auth/start', async (route) => {
    returnTo = (route.request().postDataJSON() as { return_to: string }).return_to
    await route.fulfill({
      json: {
        data: {
          session_id: 'test',
          authorization_url: 'https://example.com/authorize',
          direct: true,
          callback_expected: true,
        },
      },
    })
  })
  await page.goto('/#settings/integrations')
  const card = page.getByRole('region', { name: 'Gmail', exact: true })
  await card.getByRole('button', { name: 'Manage Gmail' }).click()
  await card.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Sign in to gmail' })).toBeVisible()
  await expect.poll(() => returnTo).toContain('#settings/integrations')
  await page.keyboard.press('Escape')
  const toggle = card.getByRole('switch', { name: 'Gmail attachments' })
  await expect(toggle).not.toBeChecked()
  await toggle.click()
  await expect(toggle).toBeChecked()
  await toggle.click()
  await expect(toggle).not.toBeChecked()
  await expect(card).toContainText('2 active follows')
  await expect(page).toHaveURL(/#settings\/integrations$/u)
})

test('WhatsApp checks the selected bridge only on request and clears its pairing code when closed', async ({
  page,
}) => {
  const status: IntegrationStatus = {
    provider: 'whatsapp',
    servers: ['team-chat'],
    host_required: [],
    following: 3,
    replies: false,
    dms: false,
    groups: false,
    last_event_at: null,
  }
  await page.route('**/api/mcp/integration-status', async (route) => route.fulfill({ json: { data: [status] } }))
  await page.route('**/api/whatsapp/team-chat/health', async (route) =>
    route.fulfill({
      json: { data: { connected: false, paired: true, outdated: false, checked_at: new Date().toISOString() } },
    }),
  )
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
  await expect(page.getByText('Linked device offline', { exact: false })).toBeVisible()
  await page.getByRole('button', { name: 'Manage WhatsApp' }).click()
  await page.getByRole('button', { name: 'Advanced' }).click()
  await page.getByText('Bridge setup', { exact: true }).click()
  await expect(page.getByText('WHATSAPP_BRIDGE_TOKEN', { exact: true })).toBeVisible()
  expect(checks).toBe(0)
  await page.getByRole('button', { name: 'Account', exact: true }).click()
  await page.getByRole('button', { name: 'Check phone link' }).click()
  const dialog = page.getByRole('dialog', { name: 'WhatsApp bridge' })
  await expect(dialog).toContainText('team-chat')
  await expect.poll(() => checks).toBe(1)
  await dialog.getByRole('button', { name: 'Request QR code' }).click()
  const code = page.getByRole('img', { name: 'WhatsApp pairing code' })
  await expect(code).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(code).toHaveCount(0)
})

test('existing accounts keep their follows and management stays in Integrations', async ({ page }) => {
  const rows = [
    { provider: 'gmail', servers: ['gmail'], following: 7 },
    { provider: 'slack', servers: ['plugin:slack:slack', 'slack-user'], following: 13 },
    { provider: 'whatsapp', servers: ['whatsapp'], following: 4 },
  ]
  await page.route('**/api/mcp/integration-status', async (route) =>
    route.fulfill({
      json: { data: rows.map((row) => ({ ...row, host_required: [], replies: true, last_event_at: null })) },
    }),
  )
  const servers = rows.flatMap((row) =>
    row.servers.map((name) => ({
      name,
      scope: 'user',
      recognised_as: name === 'slack-user' ? 'slack-client' : row.provider,
      transport: { type: name === 'slack-user' ? 'stdio' : 'http' },
      status: 'connected',
      sign_in: 'again',
      tools: [{ name: 'read' }],
    })),
  )
  await page.route('**/api/capabilities', async (route) =>
    route.fulfill({ json: { data: { servers, probed_at: new Date().toISOString() } } }),
  )
  await page.goto('/#settings/integrations')
  const main = page.getByRole('main')
  for (const row of rows) {
    await expect(main.getByText(`${String(row.following)} active follows`)).toBeVisible()
  }
  await expect(main.getByText('Phone connected', { exact: false })).toBeVisible()
  await expect(main.getByText('2 connections online', { exact: false })).toBeVisible()
  await expect(main.getByRole('button', { name: /^Manage / })).toHaveCount(3)
  await main.getByRole('button', { name: 'Manage Slack' }).click()
  await expect(main.getByText('Personal Slack (slack-user)')).toBeVisible()
  await expect(main.getByRole('button', { name: 'Connect Gmail' })).toHaveCount(0)
  await expect(main.getByText('Slack workspace', { exact: true })).toBeVisible()
  await main.getByRole('button', { name: 'Manage Gmail' }).click()
  await expect(main.getByRole('region', { name: 'Gmail' }).getByRole('button', { name: 'Sign in again' })).toBeVisible()

  await expect(main.getByText('Slack thread access', { exact: true })).toBeVisible()
  await expect(page).toHaveURL(/#settings\/integrations$/u)
})

test('adding Gmail keeps sign-in open across account refresh', async ({ page }) => {
  let created = false
  await page.route('**/api/mcp/integration-status', async (route) =>
    route.fulfill({
      json: {
        data: [
          {
            provider: 'gmail',
            servers: created ? ['gmail'] : [],
            following: 0,
            host_required: [],
            replies: false,
            last_event_at: null,
          },
        ],
      },
    }),
  )
  await page.route('**/api/mcp/servers', async (route) => {
    expect(route.request().method()).toBe('POST')
    created = true
    await route.fulfill({ json: { data: { name: 'gmail' } } })
  })
  await page.route('**/api/mcp/gmail/auth/start', async (route) =>
    route.fulfill({
      json: {
        data: {
          session_id: 'test',
          authorization_url: 'https://example.com/authorize',
          direct: true,
          callback_expected: true,
        },
      },
    }),
  )
  await page.goto('/#settings/integrations')
  await page.getByRole('button', { name: 'Connect Gmail' }).click()
  await page.getByLabel('Client ID', { exact: true }).fill('mock')
  await page.getByLabel('Client secret', { exact: true }).fill('mock')
  await page.getByRole('button', { name: 'Continue to sign-in' }).click()
  await expect(page.getByText('0 active follows')).toBeAttached()
  await expect(page.getByRole('dialog', { name: 'Sign in to gmail' })).toBeVisible()
})

test('managed drivers leave the custom server list without losing tools or follows', async ({ page }) => {
  const gmail = { name: 'gmail', managed: true, native: false, source: 'user', revision: 'a'.repeat(64) }
  const rows = [
    { provider: 'gmail', drivers: [gmail] },
    {
      provider: 'slack',
      drivers: [
        { ...gmail, name: 'plugin:slack:slack', source: 'plugin' },
        { ...gmail, name: 'slack-user' },
      ],
    },
    { provider: 'whatsapp', drivers: [{ ...gmail, name: 'whatsapp' }] },
  ]
  await page.route('**/api/mcp/integration-status', async (route) =>
    route.fulfill({
      json: {
        data: rows.map((row) => ({
          ...row,
          servers: row.drivers.map((d) => d.name),
          following: 7,
          replies: true,
          host_required: [],
          last_event_at: null,
        })),
      },
    }),
  )
  const servers = [...rows.flatMap((row) => row.drivers), { ...gmail, name: 'unrelated' }].map(({ name, source }) => ({
    name,
    source,
    scope: source === 'plugin' ? 'dynamic' : 'user',
    status: 'connected',
    transport: { type: 'http', target: 'https://example.com' },
    tools: [{ name: 'read_mail', description: 'Read messages' }],
    sign_in: 'none',
    recognised_as: name === 'gmail' ? 'gmail' : null,
    server_version: null,
    error: null,
  }))
  await page.route('**/api/capabilities', async (route) =>
    route.fulfill({
      json: { data: { servers, skill_groups: [], builtin_commands: [], probed_at: new Date().toISOString() } },
    }),
  )
  await page.route('**/api/capabilities/refresh', async (route) => route.fulfill({ json: { data: {} } }))
  await page.route('**/api/mcp/integration-dependencies', async (route) =>
    route.fulfill({
      json: {
        data: [
          {
            provider: 'gmail',
            active_follows: 7,
            archived_follows: 2,
            blockers: [],
            servers: [{ name: 'gmail', agents: 1, permissions: 0, credentials: 0, pending: 0 }],
          },
        ],
      },
    }),
  )
  await page.route('**/api/mcp/integration-runtime/gmail', async (route) => {
    const body = route.request().postDataJSON() as { native: boolean; revision: string }
    expect(body.revision).toBe(gmail.revision)
    gmail.native = body.native
    await route.fulfill({ json: { data: gmail } })
  })
  await page.route('**/api/mcp/integration-owner/gmail', async (route) => {
    expect(route.request().method()).toBe('PUT')
    gmail.managed = (route.request().postDataJSON() as { managed: boolean }).managed
    await route.fulfill({ json: { data: gmail } })
  })
  await page.goto('/#settings/mcp')
  const main = page.getByRole('main')
  await expect(main.getByRole('button', { name: 'Remove unrelated' })).toBeVisible()
  for (const server of servers.slice(0, -1)) {
    await expect(main.getByText(server.name, { exact: true })).toHaveCount(0)
  }
  await page.goto('/#settings/integrations')
  const card = page.getByRole('region', { name: 'Gmail', exact: true })
  await card.getByRole('button', { name: 'Manage Gmail' }).click()
  await card.getByRole('button', { name: 'Advanced' }).click()
  await card.getByText('1 tool', { exact: true }).click()
  await expect(card.getByText('read_mail')).toBeVisible()
  for (const name of ['Use native tools', 'Restore connector tools']) {
    await card.getByRole('button', { name }).click()
    await page.getByRole('button', { name, exact: true }).last().click()
    await expect(card.getByRole('button', { name: 'Switch to manual' })).toBeEnabled({
      enabled: name === 'Restore connector tools',
    })
    await expect(card.getByText('7 active follows')).toBeVisible()
  }
  await card.getByRole('button', { name: 'Switch to manual' }).click()
  await page.getByRole('button', { name: 'Switch to manual', exact: true }).last().click()
  await expect(card.getByText('Manual management', { exact: true })).toBeVisible()
  await card.getByRole('button', { name: 'Manage in Integrations' }).click()
  await expect(card.getByText('Managed by Integrations')).toBeVisible()
  await expect(card.getByText('7 active follows')).toBeVisible()
})
