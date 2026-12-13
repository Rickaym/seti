import {
  MCP_SLACK_CLIENT_NOTE,
  type AuditPage,
  type McpMark,
  type MessagePage,
  type PermissionRequest,
} from '@seti/shared'
import { apiData, expect, test, toasts } from './support/fixtures.js'
import type { HostServer } from './support/host-mcp.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { archiveSenders, askedFor, sendCard } from './support/request-sends.js'
import { addSlackClient, clientTool, markedSlackClient, removeSlackClient, TEAM_CORE } from './support/slack-client.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, failureToasts: true })

const servers: HostServer[] = []

test.afterEach(async ({ page, request }) => {
  await page.goto('about:blank')
  await archiveSenders(request)
  for (const server of servers.splice(0)) {
    await removeSlackClient(request, server)
  }
})

const TYPO = 'Release 91 is lvie for everyone.'
const FIXED = 'Release 91 is live for everyone.'
const REACTION = { channel_id: '#team-core', timestamp: '1796235705.689969', emoji: 'white_check_mark' }

async function marked(): Promise<HostServer> {
  const server = await markedSlackClient()
  servers.push(server)
  return server
}

/** What the stand-in agent's tool result says it ran, as it appears inside the transcript's JSON. */
const ranWith = (input: Record<string, unknown>) => JSON.stringify(`ran with ${JSON.stringify(input)}`).slice(1, -1)

test("a send of the user's own Slack server reads Send to #team-core and goes out once, edited in place", async ({
  page,
  request,
}) => {
  const server = await marked()
  await page.goto('/#settings')
  const input = { channel_id: '#team-core', text: TYPO, content_type: 'text/plain' }
  const { task, card } = await askedFor(page, request, clientTool(server, 'conversations_add_message'), input)
  await expect(card).toContainText('Send to #team-core')
  await expect(card.getByRole('button', { name: `Send: ${task.title}` })).toBeVisible()
  await card.screenshot({ path: test.info().outputPath('notification.png') })
  await page.goto(`/#agents/${task.id}`)
  const chat = sendCard(page)
  await expect(chat.getByTestId('plain-message')).toHaveText(TYPO)
  await chat.getByTestId('plain-action-hint').hover()
  await expect(page.getByRole('tooltip')).toContainText(`Channel ${TEAM_CORE}`)
  await chat.screenshot({ path: test.info().outputPath('card-resting.png') })
  await chat.getByRole('button', { name: /^Edit message/ }).click()
  await chat.getByRole('textbox', { name: 'Message' }).fill(FIXED)
  await expect(chat.getByText('Edited', { exact: true })).toBeVisible()
  await chat.screenshot({ path: test.info().outputPath('card-edited.png') })
  await chat.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(chat).toHaveCount(0)

  const { messages } = await apiData<MessagePage>(request, `/tasks/${task.id}/messages?limit=100`)
  expect(JSON.stringify(messages).match(/ran with/g) ?? []).toHaveLength(1)
  expect(JSON.stringify(messages)).toContain(ranWith({ ...input, text: FIXED }))
  const asked = await apiData<PermissionRequest[]>(request, `/tasks/${task.id}/permission-requests`)
  expect(asked.map((one) => [one.state, one.edited])).toEqual([['allowed', ['text']]])
})

test('a #name Seti does not know shows as given, Markdown as its source, and only opens from the notification', async ({
  page,
  request,
}) => {
  const server = await marked()
  await page.goto('/#settings')
  const input = { channel_id: '#elsewhere', text: '*Release 91* is live' }
  const { task, card } = await askedFor(page, request, clientTool(server, 'conversations_add_message'), input)
  await expect(card).toContainText('Send to #elsewhere')
  await expect(card).toContainText('Seti does not know this channel. Markdown')
  await expect(card.getByRole('button', { name: `Send: ${task.title}` })).toHaveCount(0)
  await expect(card.getByRole('button', { name: `Open: ${task.title}` })).toBeVisible()
  await card.screenshot({ path: test.info().outputPath('unknown-channel.png') })
})

const LINES = 'Release 91 is live\n- web\n- api\nThanks all\nsee you'

test('a Markdown send shows the lines Slack joins, and Line breaks sends it as plain text', async ({
  page,
  request,
}) => {
  const server = await marked()
  await page.goto('/#settings')
  const input = { channel_id: '#team-core', text: LINES, content_type: 'text/markdown' }
  const { task } = await askedFor(page, request, clientTool(server, 'conversations_add_message'), input)
  await page.goto(`/#agents/${task.id}`)
  const chat = sendCard(page)
  await expect(chat.getByTestId('plain-message')).toHaveText('Release 91 is live\n- web\n- apiThanks allsee you')
  await expect(chat).toContainText('Markdown: Slack joins 2 line breaks')
  const keep = chat.getByRole('switch', { name: 'Line breaks' })
  await keep.hover()
  await expect(page.getByRole('tooltip')).toContainText('content_type text/plain')
  await chat.screenshot({ path: test.info().outputPath('markdown-joined.png') })
  await keep.click()
  await expect(chat.getByTestId('plain-message')).toHaveText(LINES)
  await expect(chat).toContainText('Plain text')
  await expect(chat).not.toContainText('Slack joins')
  await chat.screenshot({ path: test.info().outputPath('markdown-kept.png') })
  await chat.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(chat).toHaveCount(0)

  const { messages } = await apiData<MessagePage>(request, `/tasks/${task.id}/messages?limit=100`)
  expect(JSON.stringify(messages)).toContain(ranWith({ ...input, content_type: 'text/plain' }))
  const asked = await apiData<PermissionRequest[]>(request, `/tasks/${task.id}/permission-requests`)
  expect(asked.map((one) => [one.state, one.edited])).toEqual([['allowed', ['content_type']]])
})

test('a reaction reads as React :emoji: with Yes and No and nothing to edit', async ({ page, request }) => {
  const server = await marked()
  await page.goto('/#settings')
  const { task, card } = await askedFor(page, request, clientTool(server, 'reactions_add'), REACTION)
  await expect(card).toContainText('React :white_check_mark: to a message in #team-core')
  await expect(card.getByRole('button', { name: /^Edit message/ })).toHaveCount(0)
  await card.screenshot({ path: test.info().outputPath('reaction.png') })
  await card.getByRole('button', { name: `Yes: ${task.title}` }).click()
  await expect(card).toHaveCount(0)
  const asked = await apiData<PermissionRequest[]>(request, `/tasks/${task.id}/permission-requests`)
  expect(asked.map((one) => one.state)).toEqual(['allowed'])
})

const NO_PAYLOAD = 'This tool has no "payload" argument; its message goes in "text"'

test('a send with an argument the tool lacks says so, quotes its message, and Deny tells the agent', async ({
  page,
  request,
}) => {
  const server = await marked()
  await page.goto('/#settings')
  const input = { channel_id: '#team-core', payload: LINES, thread_ts: '1796235705.689969', content_type: 'text/plain' }
  const { task, card } = await askedFor(page, request, clientTool(server, 'conversations_add_message'), input)
  await expect(card).toContainText(NO_PAYLOAD)
  await page.goto(`/#agents/${task.id}`)
  const chat = sendCard(page)
  await expect(chat).toContainText(NO_PAYLOAD)
  await expect(chat.getByTestId('plain-message')).toHaveText(LINES)
  await expect(chat.getByRole('button', { name: /^Edit message/ })).toHaveCount(0)
  const note = chat.getByRole('textbox', { name: 'Note for the agent if you deny' })
  await expect(note).toHaveValue(`${NO_PAYLOAD}.`)
  await chat.screenshot({ path: test.info().outputPath('unknown-argument.png') })
  await chat.getByRole('button', { name: 'Deny', exact: true }).click()
  await expect(chat).toHaveCount(0)

  const asked = await apiData<PermissionRequest[]>(request, `/tasks/${task.id}/permission-requests`)
  expect(asked.map((one) => [one.state, one.message])).toEqual([['denied', `${NO_PAYLOAD}.`]])
  const { messages } = await apiData<MessagePage>(request, `/tasks/${task.id}/messages?limit=100`)
  expect(JSON.stringify(messages)).not.toContain('ran with')
})

test('an unmarked server with the same tools stays in the generic form', async ({ page, request }) => {
  const server = addSlackClient()
  servers.push(server)
  await page.goto('/#settings')
  const input = { channel_id: '#team-core', text: TYPO, content_type: 'text/plain' }
  const { task, card } = await askedFor(page, request, clientTool(server, 'conversations_add_message'), input)
  await expect(card).not.toContainText('Send to #team-core')
  await expect(card.getByRole('button', { name: `Send: ${task.title}` })).toHaveCount(0)
})

const PROBE_TIMEOUT_MS = 60_000

test('Treat as marks a server as your Slack client once you read what it means', async ({ page, request }) => {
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
  const main = page.getByRole('main')
  await main.getByRole('button', { name: `Treat ${server.name} as` }).click({ timeout: PROBE_TIMEOUT_MS })
  const dialog = page.getByRole('dialog', { name: `Treat ${server.name} as` })
  await dialog.getByRole('combobox', { name: 'Service' }).click()
  await page.getByRole('option', { name: 'Slack client' }).click()
  await expect(dialog.getByTestId('treat-as-note')).toHaveText(MCP_SLACK_CLIENT_NOTE)
  await dialog.screenshot({ path: test.info().outputPath('mark-dialog.png') })
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(toasts(page).filter({ hasText: `${server.name} is treated as your Slack` })).toBeVisible()
  await expect(dialog).toHaveCount(0)
  await main.screenshot({ path: test.info().outputPath('mcp-settings.png') })
  const audit = await apiData<AuditPage>(request, `/audit?kind=mcp.mark_changed&q=${server.name}&limit=5`)
  expect(audit.events.map((event) => event.summary)).toContain(`Marked MCP server ${server.name} as your Slack`)
})
