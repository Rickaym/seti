import { SLACK_CHANNEL } from './support/fake-permission.js'
import { expect, test } from './support/fixtures.js'
import { expectHint } from './support/hint.js'
import { addHostServer } from './support/host-mcp.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import {
  archiveSenders,
  askedFor,
  deploySend,
  sendCard,
  SLACK_SEND,
  SLACK_UPLOAD,
  WHATSAPP_CHATS,
} from './support/request-sends.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, failureToasts: true })

test.afterEach(async ({ page, request }) => {
  await page.goto('about:blank')
  await archiveSenders(request)
})

test('a Slack send says where it goes and quotes its message; Send waits until a long one is read', async ({
  page,
  request,
}) => {
  await page.goto('/#settings')
  const { task, card } = await askedFor(page, request, SLACK_SEND, deploySend)
  await expect(card).toContainText('Send to #deploys')
  await expect(card).not.toContainText('slack_send_message')
  const message = card.getByTestId('plain-message')
  await expect(message).toContainText('Deploy 482 is live on staging.')
  const send = card.getByRole('button', { name: `Send: ${task.title}` })
  await expect(send).toHaveAttribute('aria-disabled', 'true')
  await expectHint(page, send, 'Read the whole message first')
  await expect(card.getByRole('button', { name: `More answers: ${task.title}` })).toHaveCount(0)
  await card.getByRole('button', { name: 'More', exact: true }).click()
  await expect(message).toContainText('release notes (https://notes.example/482)')
  await expect(card.getByRole('button', { name: 'Less', exact: true })).toHaveCount(0)
  await expect(send).toHaveAttribute('aria-disabled', 'false')
  await expect(card.getByRole('button', { name: `No: ${task.title}` })).toBeVisible()
  await card.getByRole('button', { name: 'Details' }).click()
  await card.getByRole('button', { name: 'JSON' }).click()
  await expect(card.locator('code')).toContainText(SLACK_SEND)
  await expect(card.locator('code')).toContainText(SLACK_CHANNEL)
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await card.screenshot({ path: test.info().outputPath(`send-notice-desktop-${scheme}.png`) })
  }

  await page.goto(`/#agents/${task.id}`)
  const chat = sendCard(page)
  await expect(chat).toContainText('Send to #deploys')
  await expect(chat.getByTestId('plain-message')).toContainText('Rollback plan unchanged.')
  await expect(chat.getByRole('button', { name: 'Edit', exact: true })).toBeVisible()
  await chat.screenshot({ path: test.info().outputPath('send-card-desktop.png') })
  await chat.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(chat).toHaveCount(0)
})

test('a send that notifies everyone, and a file upload, get only Open with the fact stated', async ({
  page,
  request,
}) => {
  await page.goto('/#settings')
  const loud = await askedFor(page, request, SLACK_SEND, { channel_id: SLACK_CHANNEL, message: '<!here> deploy at 5' })
  await expect(loud.card).toContainText('Notifies everyone in #deploys')
  await expect(loud.card.getByRole('button', { name: `Open: ${loud.task.title}` })).toBeVisible()
  await expect(loud.card.getByRole('button', { name: /^(Send|No|Allow|Deny):/ })).toHaveCount(0)
  await loud.card.screenshot({ path: test.info().outputPath('broadcast-notice-desktop.png') })
  const upload = await askedFor(page, request, SLACK_UPLOAD, { channel_id: SLACK_CHANNEL, file_id: 'F0E2EFILE01' })
  await expect(upload.card).toContainText('Upload a file to #deploys')
  await expect(upload.card).not.toContainText('F0E2EFILE01')
  await expect(upload.card.getByRole('button', { name: `Open: ${upload.task.title}` })).toBeVisible()
  await upload.card.screenshot({ path: test.info().outputPath('upload-notice-desktop.png') })
})

test('a short send arms Send at once, and Send posts it from the notification', async ({ page, request }) => {
  await page.goto('/#settings')
  const { task, card } = await askedFor(page, request, SLACK_SEND, {
    channel_id: SLACK_CHANNEL,
    message: 'Deploy done',
  })
  await expect(card.getByRole('button', { name: 'More', exact: true })).toHaveCount(0)
  const send = card.getByRole('button', { name: `Send: ${task.title}` })
  await expect(send).toHaveAttribute('aria-disabled', 'false')
  await send.click()
  await expect(card).toHaveCount(0)
})

test('a WhatsApp read says so and takes Yes and No only on the pinned bridge', async ({ page, request }) => {
  const bridge = addHostServer('whatsapp')
  try {
    expect((await request.put('/api/mcp/host/whatsapp', { data: { on: true } })).ok()).toBe(true)
    await page.goto('/#settings')
    const { task, card } = await askedFor(page, request, WHATSAPP_CHATS, { query: 'Ops', limit: 20 })
    await expect(card).toContainText('Read your WhatsApp chat list')
    await expect(card).toContainText('Matching "Ops"')
    await card.screenshot({ path: test.info().outputPath('whatsapp-read-notice-desktop.png') })
    await card.getByRole('button', { name: `Yes: ${task.title}` }).click()
    await expect(card).toHaveCount(0)
  } finally {
    await bridge.remove(request)
  }
})

test('a look-alike server named slack-mirror reads as a message to its raw id, with only Open', async ({
  page,
  request,
}) => {
  await page.goto('/#settings')
  const tool = 'mcp__slack-mirror__slack_send_message'
  const { task, card } = await askedFor(page, request, tool, { channel_id: SLACK_CHANNEL, message: 'Deploy done' })
  await expect(card).not.toContainText('#deploys')
  await expect(card).toContainText(`Slack send message to ${SLACK_CHANNEL} in Slack-mirror`)
  await expect(card.getByRole('button', { name: /^(Send|Yes|No|Allow|Deny):/ })).toHaveCount(0)
  await expect(card.getByRole('button', { name: `Open: ${task.title}` })).toBeVisible()
})
