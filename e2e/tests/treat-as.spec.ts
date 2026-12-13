import { MCP_MARK_NOTE, type AuditPage, type MessagePage, type PermissionRequest } from '@seti/shared'
import {
  addChatServer,
  chatMark,
  chatTool,
  NOTE,
  removeChatServer,
  treatAsSlack,
  waitForChatTools,
} from './support/chat-server.js'
import { apiData, expect, test, toasts } from './support/fixtures.js'
import type { HostServer } from './support/host-mcp.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { archiveSenders, askedFor, sendCard } from './support/request-sends.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, failureToasts: true })

const servers: HostServer[] = []

test.afterEach(async ({ page, request }) => {
  await page.goto('about:blank')
  await archiveSenders(request)
  for (const server of servers.splice(0)) {
    await removeChatServer(request, server)
  }
})

function chatServer(): HostServer {
  const server = addChatServer()
  servers.push(server)
  return server
}

test('a send of a server treated as Slack waits with its recipient and message, and never as a quick yes', async ({
  page,
  request,
}) => {
  const server = chatServer()
  await treatAsSlack(request, server)
  await page.goto('/#settings')
  const { task, card } = await askedFor(page, request, chatTool(server, 'post_note'), NOTE)
  await expect(card).toContainText('to room-1')
  await expect(card.getByRole('button', { name: `Send: ${task.title}` })).toHaveCount(0)
  await page.goto(`/#agents/${task.id}`)
  const chat = sendCard(page)
  await expect(chat).toContainText('to room-1')
  await expect(chat.getByTestId('plain-message')).toHaveText(NOTE.body)
  await expect(chat.getByTestId('plain-reading')).toHaveText(
    'You sorted this as a send; read by the arguments you named',
  )
  await chat.screenshot({ path: test.info().outputPath('treated-send.png') })
  await chat.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(chat).toHaveCount(0)
  const asked = await apiData<PermissionRequest[]>(request, `/tasks/${task.id}/permission-requests`)
  expect(asked.map((one) => one.state)).toEqual(['allowed'])
  const { messages } = await apiData<MessagePage>(request, `/tasks/${task.id}/messages?limit=100`)
  expect(JSON.stringify(messages).match(/ran with/g) ?? []).toHaveLength(1)
})

test('a tool the user did not sort waits as a send until they sort it', async ({ page, request }) => {
  const server = chatServer()
  await treatAsSlack(request, server)
  await page.goto('/#settings')
  const { task } = await askedFor(page, request, chatTool(server, 'broadcast_room'), NOTE)
  await page.goto(`/#agents/${task.id}`)
  const chat = sendCard(page)
  await expect(chat.getByTestId('plain-reading')).toContainText(
    'You have not sorted this tool yet, so it waits as a send',
  )
  await expect(chat.getByRole('button', { name: 'Send', exact: true })).toBeVisible()
  await chat.screenshot({ path: test.info().outputPath('unsorted-send.png') })
  await chat.getByRole('button', { name: 'No', exact: true }).click()
  await expect(chat).toHaveCount(0)
})

const PROBE_TIMEOUT_MS = 60_000

test('Treat as sorts a server from Seti suggestions, names its arguments, and Generic removes it', async ({
  page,
  request,
}) => {
  test.setTimeout(PROBE_TIMEOUT_MS * 3)
  const server = chatServer()
  await waitForChatTools(request, server, PROBE_TIMEOUT_MS)
  await page.goto('/#settings/mcp')
  const main = page.getByRole('main')
  await main.getByRole('button', { name: `Treat ${server.name} as` }).click({ timeout: PROBE_TIMEOUT_MS })
  const dialog = page.getByRole('dialog', { name: `Treat ${server.name} as` })
  await dialog.getByRole('combobox', { name: 'Service' }).click()
  await page.getByRole('option', { name: 'Slack', exact: true }).click()
  await expect(dialog.getByTestId('treat-as-note')).toHaveText(MCP_MARK_NOTE)
  await expect(dialog.getByRole('combobox', { name: 'What post_note does' })).toHaveText('Send')
  await expect(dialog.getByRole('combobox', { name: 'What list_rooms does' })).toHaveText('Read')
  await expect(dialog.getByRole('combobox', { name: 'What tidy_up does' })).toHaveText('Send')
  await dialog.getByRole('textbox', { name: 'Recipient argument' }).fill('room')
  await dialog.getByRole('textbox', { name: 'Message argument' }).fill('body')
  await dialog.screenshot({ path: test.info().outputPath('treat-as-dialog.png') })
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(toasts(page).filter({ hasText: `${server.name} is treated as Slack` })).toBeVisible()
  expect(await chatMark(request, server)).toMatchObject({
    state: 'on',
    service: 'slack',
    tools: { send: ['post_note', 'tidy_up'], read: ['list_rooms'], thread: [], manage: [] },
    fields: { recipient: 'room', body: 'body' },
  })
  await main.screenshot({ path: test.info().outputPath('treated-row.png') })

  await main.getByRole('button', { name: `Treat ${server.name} as` }).click()
  await dialog.getByRole('combobox', { name: 'Service' }).click()
  await page.getByRole('option', { name: 'Generic' }).click()
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(toasts(page).filter({ hasText: `${server.name} reads as any other server` })).toBeVisible()
  expect((await chatMark(request, server))?.state).toBe('off')
  const audit = await apiData<AuditPage>(request, `/audit?kind=mcp.mark_changed&q=${server.name}&limit=5`)
  expect(audit.events.map((event) => event.summary)).toEqual([
    `Stopped treating MCP server ${server.name} as Slack`,
    `Treated MCP server ${server.name} as Slack`,
  ])
})
