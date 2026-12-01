import { expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { archiveSenders, askedFor, deploySend, sendCard, SLACK_SEND } from './support/request-sends.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, failureToasts: true })

test.afterEach(async ({ page, request }) => {
  await page.goto('about:blank')
  await archiveSenders(request)
})

test('on a phone a Slack send reads as its place and message, with Send and No that fit', async ({ page, request }) => {
  await page.goto('/#settings')
  const { task, card } = await askedFor(page, request, SLACK_SEND, deploySend)
  await expect(card).toContainText('Send to #deploys')
  await expect(card.getByTestId('plain-message')).toContainText('Deploy 482 is live on staging.')
  await expectTouchTarget(card.getByRole('button', { name: `Send: ${task.title}` }), 'Send')
  await expectTouchTarget(card.getByRole('button', { name: `No: ${task.title}` }), 'No')
  await expectFitsPhone(page, 'a send notification')
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await card.screenshot({ path: test.info().outputPath(`send-notice-phone-${scheme}.png`) })
  }

  await page.goto(`/#agents/${task.id}`)
  const chat = sendCard(page)
  await expect(chat.getByTestId('plain-message')).toContainText('Rollback plan unchanged.')
  await expectTouchTarget(chat.getByRole('button', { name: 'Send', exact: true }), 'Send on the card')
  await expectFitsPhone(page, 'a send card')
  await chat.screenshot({ path: test.info().outputPath('send-card-phone.png') })
})
