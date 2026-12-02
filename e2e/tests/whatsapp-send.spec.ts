import type { PermissionRequest } from '@seti/shared'
import { apiData, expect, test } from './support/fixtures.js'
import type { HostServer } from './support/host-mcp.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { archiveSenders, askedFor, sendCard } from './support/request-sends.js'
import { bridgeDelivers, freshName, freshNumber, pinBridge, ranWith, WHATSAPP_SEND } from './support/whatsapp-send.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, failureToasts: true })

let bridge: HostServer | null = null

test.beforeEach(async ({ request }) => {
  bridge = await pinBridge(request)
})

test.afterEach(async ({ page, request }) => {
  await page.goto('about:blank')
  await archiveSenders(request)
  await bridge?.remove(request)
})

const TYPO = 'Running 10 minutes lte, sorry'
const FIXED = 'Running 10 minutes late, sorry'

test('a send to a contact the bridge named shows the name and number, is edited in place and sent from the notification', async ({
  page,
  request,
  baseURL,
}) => {
  const number = freshNumber()
  const name = freshName('Defne')
  await bridgeDelivers(request, baseURL ?? '', number, name)
  await page.goto('/#settings')
  const recipient = `${number}@s.whatsapp.net`
  const { task, card } = await askedFor(page, request, WHATSAPP_SEND, { recipient, message: TYPO })
  await expect(card).toContainText(`Message ${name} on WhatsApp`)
  await expect(card.getByTestId('plain-detail')).toHaveText(`+${number}`)
  await expect(card.getByTestId('plain-message')).toHaveText(TYPO)
  const send = card.getByRole('button', { name: `Send: ${task.title}` })
  await expect(send).toHaveAttribute('aria-disabled', 'false')
  await expect(card.getByRole('button', { name: `No: ${task.title}` })).toBeVisible()
  await expect(card.getByRole('button', { name: /^Always/ })).toHaveCount(0)
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await card.screenshot({ path: test.info().outputPath(`whatsapp-notice-${scheme}.png`) })
  }
  await card.getByRole('button', { name: /^Edit message/ }).click()
  await card.getByRole('textbox', { name: 'Message' }).fill(FIXED)
  await expect(card.getByText('Edited', { exact: true })).toBeVisible()
  await card.screenshot({ path: test.info().outputPath('whatsapp-notice-edited.png') })
  await send.click()
  await expect(card).toHaveCount(0)
  await expect.poll(async () => ranWith(request, task.id, { recipient, message: FIXED })).toBe(1)
  expect(await ranWith(request, task.id, { recipient, message: TYPO })).toBe(0)
  const asked = await apiData<PermissionRequest[]>(request, `/tasks/${task.id}/permission-requests`)
  expect(asked.map((one) => [one.state, one.edited])).toEqual([['allowed', ['message']]])
})

test('the card and the Requests page name the contact, edit in place with Reset, and Send sends the edit', async ({
  page,
  request,
  baseURL,
}) => {
  const number = freshNumber()
  const name = freshName('Defne')
  await bridgeDelivers(request, baseURL ?? '', number, name)
  await page.goto('/#settings')
  const recipient = `${number}@s.whatsapp.net`
  const { task } = await askedFor(page, request, WHATSAPP_SEND, { recipient, message: TYPO })
  await page.goto('/#requests')
  const listed = page.getByRole('main').getByRole('region', { name: /^Permission request for/ })
  await expect(listed).toContainText(`Message ${name} on WhatsApp`)
  await expect(listed.getByTestId('plain-detail')).toHaveText(`+${number}`)
  await expect(listed.getByRole('button', { name: /^Edit message/ })).toBeVisible()
  await listed.screenshot({ path: test.info().outputPath('whatsapp-requests-page.png') })

  await page.goto(`/#agents/${task.id}`)
  const chat = sendCard(page)
  await expect(chat).toContainText(`Message ${name} on WhatsApp`)
  await expect(chat.getByTestId('plain-detail')).toHaveText(`+${number}`)
  await chat.getByRole('button', { name: /^Edit message/ }).click()
  const box = chat.getByRole('textbox', { name: 'Message' })
  await box.fill('')
  await expect(chat.getByRole('alert')).toHaveText('A message cannot be empty')
  await chat.getByRole('button', { name: 'Reset' }).click()
  await expect(chat.getByTestId('plain-message')).toHaveText(TYPO)
  await chat.getByRole('button', { name: /^Edit message/ }).click()
  await box.fill(FIXED)
  await expect(chat.getByText('Edited', { exact: true })).toBeVisible()
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await chat.screenshot({ path: test.info().outputPath(`whatsapp-card-edited-${scheme}.png`) })
  }
  await chat.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(chat).toHaveCount(0)
  await expect.poll(async () => ranWith(request, task.id, { recipient, message: FIXED })).toBe(1)
})

test('a number Seti has never seen named keeps its number and gets only Open', async ({ page, request }) => {
  await page.goto('/#settings')
  const number = freshNumber()
  const { task, card } = await askedFor(page, request, WHATSAPP_SEND, { recipient: number, message: 'Hello' })
  await expect(card).toContainText(`Message +${number} on WhatsApp`)
  await expect(card.getByRole('button', { name: `Open: ${task.title}` })).toBeVisible()
  await expect(card.getByRole('button', { name: /^(Send|No|Allow|Deny):/ })).toHaveCount(0)
  await card.screenshot({ path: test.info().outputPath('whatsapp-notice-unknown.png') })
})
