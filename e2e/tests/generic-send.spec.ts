import type { MessagePage, PermissionRequest } from '@seti/shared'
import { apiData, expect, test } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { archiveSenders, askedFor, sendCard } from './support/request-sends.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, failureToasts: true })

test.afterEach(async ({ page, request }) => {
  await page.goto('about:blank')
  await archiveSenders(request)
})

const CHAT_SEND = 'mcp__team_chat__send_message'
const MAIL_SEND = 'mcp__mailbox__send_email'
const TYPO = 'The bulid is green.'
const FIXED = 'The build is green.'

test('a send of a server Seti does not know reads as a message, and its edited text goes out once', async ({
  page,
  request,
}) => {
  await page.goto('/#settings')
  const { task, card } = await askedFor(page, request, CHAT_SEND, { chat_id: 'ops-room', text: TYPO })
  await expect(card).toContainText('Send message to ops-room in Team chat')
  await page.goto(`/#agents/${task.id}`)
  const chat = sendCard(page)
  await expect(chat.getByTestId('plain-reading')).toHaveText(
    'Read as a message to ops-room; Seti does not know this server',
  )
  await expect(chat.getByTestId('plain-message')).toHaveText(TYPO)
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await chat.screenshot({ path: test.info().outputPath(`generic-send-${scheme}.png`) })
  }
  await chat.getByRole('button', { name: /^Edit message/ }).click()
  await chat.getByRole('textbox', { name: 'Message' }).fill(FIXED)
  await chat.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(chat).toHaveCount(0)

  const { messages } = await apiData<MessagePage>(request, `/tasks/${task.id}/messages?limit=100`)
  const text = JSON.stringify(messages)
  expect(text.match(/ran with/g) ?? []).toHaveLength(1)
  expect(text).toContain(
    JSON.stringify(`ran with ${JSON.stringify({ chat_id: 'ops-room', text: FIXED })}`).slice(1, -1),
  )
  const asked = await apiData<PermissionRequest[]>(request, `/tasks/${task.id}/permission-requests`)
  expect(asked.map((one) => [one.state, one.edited])).toEqual([['allowed', ['text']]])
})

test('a mail send of a server Seti does not know reads as an email with its header', async ({ page, request }) => {
  await page.goto('/#settings')
  const mail = { to: ['team@example.com'], subject: 'Status', body: TYPO }
  const { task } = await askedFor(page, request, MAIL_SEND, mail)
  await page.goto(`/#agents/${task.id}`)
  const chat = sendCard(page)
  await expect(chat.getByTestId('email-to')).toHaveText('team@example.com')
  await expect(chat.getByTestId('email-subject')).toContainText('Status')
  await chat.getByRole('button', { name: /^Edit message/ }).click()
  await chat.getByRole('textbox', { name: 'Message' }).fill(FIXED)
  await chat.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(chat).toHaveCount(0)
  const asked = await apiData<PermissionRequest[]>(request, `/tasks/${task.id}/permission-requests`)
  expect(asked.map((one) => [one.state, one.edited])).toEqual([['allowed', ['body']]])
})

test('a send Seti cannot read with confidence keeps the generic form and says why', async ({ page, request }) => {
  await page.goto('/#settings')
  const { task } = await askedFor(page, request, CHAT_SEND, { text: TYPO })
  await page.goto(`/#agents/${task.id}`)
  const chat = sendCard(page)
  await expect(chat.getByTestId('plain-reading')).toHaveText(
    'Seti does not know this server and did not read this as a message: no argument names who receives it',
  )
  await expect(chat.getByRole('button', { name: /^Edit message/ })).toHaveCount(0)
  await expect(chat.getByRole('button', { name: 'Allow', exact: true })).toBeVisible()
})
