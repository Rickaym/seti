import {
  addChatServer,
  chatMark,
  chatTool,
  NOTE,
  removeChatServer,
  treatAsSlack,
  waitForChatTools,
} from './support/chat-server.js'
import { expect, test } from './support/fixtures.js'
import type { HostServer } from './support/host-mcp.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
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

test('on a phone a send of a treated server shows who it goes to and its message, and Send goes', async ({
  page,
  request,
}) => {
  const server = chatServer()
  await treatAsSlack(request, server)
  await page.goto('/#settings')
  const { task } = await askedFor(page, request, chatTool(server, 'post_note'), NOTE)
  await page.goto(`/#agents/${task.id}`)
  const chat = sendCard(page)
  await expect(chat).toContainText('to room-1')
  await expect(chat.getByTestId('plain-message')).toHaveText(NOTE.body)
  const send = chat.getByRole('button', { name: 'Send', exact: true })
  await expectTouchTarget(send, 'Send')
  await expectFitsPhone(page, 'a send of a treated server')
  await chat.screenshot({ path: test.info().outputPath('phone-treated-send.png') })
  await send.tap()
  await expect(chat).toHaveCount(0)
})

test('on a phone a tool the user did not sort waits as a send', async ({ page, request }) => {
  const server = chatServer()
  await treatAsSlack(request, server)
  await page.goto('/#settings')
  const { task } = await askedFor(page, request, chatTool(server, 'broadcast_room'), NOTE)
  await page.goto(`/#agents/${task.id}`)
  const chat = sendCard(page)
  await expect(chat.getByTestId('plain-reading')).toContainText('You have not sorted this tool yet')
  await chat.getByRole('button', { name: 'No', exact: true }).tap()
  await expect(chat).toHaveCount(0)
})

const PROBE_TIMEOUT_MS = 60_000

test('on a phone Treat as picks a service, confirms the tools and is removed with Generic', async ({
  page,
  request,
}) => {
  test.setTimeout(PROBE_TIMEOUT_MS * 3)
  const server = chatServer()
  await waitForChatTools(request, server, PROBE_TIMEOUT_MS)
  await page.goto('/#settings/mcp')
  const treat = page.getByRole('main').getByRole('button', { name: `Treat ${server.name} as` })
  await expect(treat).toBeVisible({ timeout: PROBE_TIMEOUT_MS })
  await expectTouchTarget(treat, 'Treat as')
  await treat.tap()
  const dialog = page.getByRole('dialog', { name: `Treat ${server.name} as` })
  await dialog.getByRole('combobox', { name: 'Service' }).tap()
  await page.getByRole('option', { name: 'Mail' }).tap()
  await expect(dialog.getByRole('combobox', { name: 'What tidy_up does' })).toHaveText('Send')
  await expectTouchTarget(dialog.getByRole('combobox', { name: 'What post_note does' }), 'a tool kind')
  await dialog.getByRole('textbox', { name: 'Recipient argument' }).fill('room')
  await dialog.getByRole('textbox', { name: 'Message argument' }).fill('body')
  await expectFitsPhone(page, 'the Treat as dialog')
  await dialog.screenshot({ path: test.info().outputPath('phone-treat-as.png') })
  await dialog.getByRole('button', { name: 'Save' }).tap()
  await expect(dialog).toHaveCount(0)
  await expect.poll(async () => (await chatMark(request, server))?.service).toBe('mail')

  await treat.tap()
  await dialog.getByRole('combobox', { name: 'Service' }).tap()
  await page.getByRole('option', { name: 'Generic' }).tap()
  await dialog.getByRole('button', { name: 'Save' }).tap()
  await expect(dialog).toHaveCount(0)
  await expect.poll(async () => (await chatMark(request, server))?.state).toBe('off')
})
