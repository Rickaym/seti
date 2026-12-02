import { expect, test } from './support/fixtures.js'
import type { HostServer } from './support/host-mcp.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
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

test('on a phone a WhatsApp send names the contact, takes an edit with a tap and Send sends it once', async ({
  page,
  request,
  baseURL,
}) => {
  const number = freshNumber()
  const name = freshName('Defne')
  await bridgeDelivers(request, baseURL ?? '', number, name)
  await page.goto('/#settings')
  const recipient = `${number}@s.whatsapp.net`
  const { task, card } = await askedFor(page, request, WHATSAPP_SEND, { recipient, message: 'Runing late' })
  await expect(card).toContainText(`Message ${name} on WhatsApp`)
  await expect(card.getByTestId('plain-detail')).toHaveText(`+${number}`)
  await expectTouchTarget(card.getByRole('button', { name: `Send: ${task.title}` }), 'Send')
  await expectTouchTarget(card.getByRole('button', { name: `No: ${task.title}` }), 'No')
  await expectFitsPhone(page, 'a WhatsApp send notification')
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await card.screenshot({ path: test.info().outputPath(`whatsapp-notice-phone-${scheme}.png`) })
  }
  await card.getByRole('button', { name: /^Edit message/ }).tap()
  await card.getByRole('textbox', { name: 'Message' }).fill('Running late')
  await expectTouchTarget(card.getByRole('button', { name: 'Reset' }), 'Reset')
  await expectFitsPhone(page, 'an edited WhatsApp notification')
  await card.screenshot({ path: test.info().outputPath('whatsapp-notice-phone-edited.png') })
  await card.getByRole('button', { name: `Send: ${task.title}` }).tap()
  await expect(card).toHaveCount(0)
  await expect.poll(async () => ranWith(request, task.id, { recipient, message: 'Running late' })).toBe(1)
})

test('on a phone the WhatsApp card names the contact and edits in place', async ({ page, request, baseURL }) => {
  const number = freshNumber()
  const name = freshName('Defne')
  await bridgeDelivers(request, baseURL ?? '', number, name)
  await page.goto('/#settings')
  const recipient = `${number}@s.whatsapp.net`
  const { task } = await askedFor(page, request, WHATSAPP_SEND, { recipient, message: 'Runing late' })
  await page.goto(`/#agents/${task.id}`)
  const chat = sendCard(page)
  await expect(chat).toContainText(`Message ${name} on WhatsApp`)
  await expect(chat.getByTestId('plain-detail')).toHaveText(`+${number}`)
  await chat.getByRole('button', { name: /^Edit message/ }).tap()
  await chat.getByRole('textbox', { name: 'Message' }).fill('Running late')
  await expect(chat.getByText('Edited', { exact: true })).toBeVisible()
  await expectFitsPhone(page, 'an edited WhatsApp card')
  await chat.screenshot({ path: test.info().outputPath('whatsapp-card-phone-edited.png') })
  await chat.getByRole('button', { name: 'Send', exact: true }).tap()
  await expect(chat).toHaveCount(0)
  await expect.poll(async () => ranWith(request, task.id, { recipient, message: 'Running late' })).toBe(1)
})
