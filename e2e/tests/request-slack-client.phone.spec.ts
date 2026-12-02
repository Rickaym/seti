import type { McpSlackClient, MessagePage } from '@seti/shared'
import { apiData, expect, test } from './support/fixtures.js'
import type { HostServer } from './support/host-mcp.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { archiveSenders, askedFor } from './support/request-sends.js'
import { addSlackClient, clientTool, markedSlackClient, removeSlackClient } from './support/slack-client.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, failureToasts: true })

const servers: HostServer[] = []

test.afterEach(async ({ page, request }) => {
  await page.goto('about:blank')
  await archiveSenders(request)
  for (const server of servers.splice(0)) {
    await removeSlackClient(request, server)
  }
})

test("on a phone a send of the user's own Slack server is edited in place and sent from the notification", async ({
  page,
  request,
}) => {
  const server = await markedSlackClient()
  servers.push(server)
  await page.goto('/#settings')
  const input = { channel_id: '#team-core', text: 'Release 91 is lvie.', content_type: 'text/plain' }
  const { task, card } = await askedFor(page, request, clientTool(server, 'conversations_add_message'), input)
  await expect(card).toContainText('Send to #team-core')
  await expectTouchTarget(card.getByRole('button', { name: /^Edit message/ }), 'the quoted message')
  await card.getByRole('button', { name: /^Edit message/ }).tap()
  await card.getByRole('textbox', { name: 'Message' }).fill('Release 91 is live.')
  await expectFitsPhone(page, "an edited send of the user's Slack server")
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await card.screenshot({ path: test.info().outputPath(`phone-notice-edited-${scheme}.png`) })
  }
  await card.getByRole('button', { name: `Send: ${task.title}` }).tap()
  await expect(card).toHaveCount(0)
  await expect
    .poll(async () => {
      const { messages } = await apiData<MessagePage>(request, `/tasks/${task.id}/messages?limit=100`)
      return JSON.stringify(messages).match(/ran with/g)?.length ?? 0
    })
    .toBe(1)
  const { messages } = await apiData<MessagePage>(request, `/tasks/${task.id}/messages?limit=100`)
  expect(JSON.stringify(messages)).toContain('Release 91 is live.')
})

test('on a phone a reaction takes Yes from the notification', async ({ page, request }) => {
  const server = await markedSlackClient()
  servers.push(server)
  await page.goto('/#settings')
  const reaction = { channel_id: '#team-core', timestamp: '1796235705.689969', emoji: 'eyes' }
  const { task, card } = await askedFor(page, request, clientTool(server, 'reactions_add'), reaction)
  await expect(card).toContainText('React :eyes: to a message in #team-core')
  const yes = card.getByRole('button', { name: `Yes: ${task.title}` })
  await expectTouchTarget(yes, 'Yes')
  await expectFitsPhone(page, 'a reaction notification')
  await card.screenshot({ path: test.info().outputPath('phone-reaction.png') })
  await yes.tap()
  await expect(card).toHaveCount(0)
})

const PROBE_TIMEOUT_MS = 60_000

test('on a phone the Slack switch marks a server after reading what it means', async ({ page, request }) => {
  test.setTimeout(PROBE_TIMEOUT_MS * 3)
  const server = addSlackClient()
  servers.push(server)
  await expect
    .poll(
      async () => {
        server.ensure()
        await request.post('/api/capabilities/refresh', { data: {}, timeout: PROBE_TIMEOUT_MS })
        const clients = await apiData<McpSlackClient[]>(request, '/mcp/slack-clients')
        return clients.find((client) => client.name === server.name)?.state
      },
      { timeout: PROBE_TIMEOUT_MS * 2 },
    )
    .toBe('off')
  await page.goto('/#settings/mcp')
  const mark = page.getByRole('main').getByRole('switch', { name: `${server.name} is your Slack` })
  await expect(mark).not.toBeChecked({ timeout: PROBE_TIMEOUT_MS })
  await expectFitsPhone(page, 'MCP servers with the Slack switch')
  await mark.tap()
  await page.getByRole('dialog', { name: 'Mark as your Slack' }).getByRole('button', { name: 'Mark' }).tap()
  await expect(mark).toBeChecked()
  await page.getByRole('main').screenshot({ path: test.info().outputPath('phone-mcp-settings.png') })
})
