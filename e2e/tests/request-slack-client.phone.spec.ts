import type { McpMark, MessagePage, PermissionRequest } from '@seti/shared'
import { apiData, expect, test } from './support/fixtures.js'
import type { HostServer } from './support/host-mcp.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { archiveSenders, askedFor, sendCard } from './support/request-sends.js'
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

/** What the stand-in agent's tool result says it ran, as it appears inside the transcript's JSON. */
const ranWith = (input: Record<string, unknown>) => JSON.stringify(`ran with ${JSON.stringify(input)}`).slice(1, -1)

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

test('on a phone a Markdown send keeps its line breaks with one tap before Send', async ({ page, request }) => {
  const server = await markedSlackClient()
  servers.push(server)
  await page.goto('/#settings')
  const text = 'Release 91 is live\nThanks all'
  const input = { channel_id: '#team-core', text, content_type: 'text/markdown' }
  const { task, card } = await askedFor(page, request, clientTool(server, 'conversations_add_message'), input)
  await expect(card.getByTestId('plain-message')).toHaveText('Release 91 is liveThanks all')
  await expect(card).toContainText('Markdown: Slack joins 1 line break')
  const keep = card.getByRole('switch', { name: 'Line breaks' })
  await expectTouchTarget(keep.locator('xpath=..'), 'Line breaks')
  await keep.tap()
  await expect(card.getByTestId('plain-message')).toHaveText(text)
  await expect(card).toContainText('Plain text')
  await expectFitsPhone(page, 'a Markdown send with its line breaks kept')
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await card.screenshot({ path: test.info().outputPath(`phone-line-breaks-${scheme}.png`) })
  }
  await card.getByRole('button', { name: `Send: ${task.title}` }).tap()
  await expect(card).toHaveCount(0)
  await expect
    .poll(async () => {
      const { messages } = await apiData<MessagePage>(request, `/tasks/${task.id}/messages?limit=100`)
      return JSON.stringify(messages).includes(ranWith({ ...input, content_type: 'text/plain' }))
    })
    .toBe(true)
})

test('on a phone a send with an argument the tool lacks says so and Deny sends that back', async ({
  page,
  request,
}) => {
  const server = await markedSlackClient()
  servers.push(server)
  await page.goto('/#settings')
  const words = 'This tool has no "payload" argument; its message goes in "text"'
  const payload = 'Release 91 is live\nThanks all'
  const input = { channel_id: '#team-core', payload, thread_ts: '1796235705.689969', content_type: 'text/plain' }
  const { task } = await askedFor(page, request, clientTool(server, 'conversations_add_message'), input)
  await page.goto(`/#agents/${task.id}`)
  const chat = sendCard(page)
  await expect(chat).toContainText(words)
  await expect(chat.getByTestId('plain-message')).toHaveText(payload)
  await expect(chat.getByRole('textbox', { name: 'Note for the agent if you deny' })).toHaveValue(`${words}.`)
  const deny = chat.getByRole('button', { name: 'Deny', exact: true })
  await expectTouchTarget(deny, 'Deny')
  await expectFitsPhone(page, 'a send with an argument the tool lacks')
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await chat.screenshot({ path: test.info().outputPath(`phone-unknown-argument-${scheme}.png`) })
  }
  await deny.tap()
  await expect(chat).toHaveCount(0)
  const asked = await apiData<PermissionRequest[]>(request, `/tasks/${task.id}/permission-requests`)
  expect(asked.map((one) => [one.state, one.message])).toEqual([['denied', `${words}.`]])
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

test('on a phone Treat as marks a server as your Slack client', async ({ page, request }) => {
  test.setTimeout(PROBE_TIMEOUT_MS * 3)
  const server = addSlackClient()
  servers.push(server)
  await expect
    .poll(
      async () => {
        server.ensure()
        await request.post('/api/capabilities/refresh', { data: {}, timeout: PROBE_TIMEOUT_MS })
        const marks = await apiData<McpMark[]>(request, '/mcp/marks')
        return marks.find((mark) => mark.name === server.name)?.client
      },
      { timeout: PROBE_TIMEOUT_MS * 2 },
    )
    .toBe(true)
  await page.goto('/#settings/mcp')
  const treat = page.getByRole('main').getByRole('button', { name: `Treat ${server.name} as` })
  await expect(treat).toBeVisible({ timeout: PROBE_TIMEOUT_MS })
  await expectTouchTarget(treat, 'Treat as')
  await expectFitsPhone(page, 'MCP servers with Treat as')
  await treat.tap()
  const dialog = page.getByRole('dialog', { name: `Treat ${server.name} as` })
  await dialog.getByRole('combobox', { name: 'Service' }).tap()
  await page.getByRole('option', { name: 'Slack client' }).tap()
  await dialog.getByRole('button', { name: 'Save' }).tap()
  await expect(dialog).toHaveCount(0)
  await expect
    .poll(async () => (await apiData<McpMark[]>(request, '/mcp/marks')).find((m) => m.name === server.name)?.state)
    .toBe('on')
  await page.getByRole('main').screenshot({ path: test.info().outputPath('phone-mcp-settings.png') })
})
