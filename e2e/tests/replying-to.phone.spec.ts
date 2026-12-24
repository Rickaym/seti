import { test } from './support/fixtures.js'
import { declareGmail } from './support/gmail-sends.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { expectMailBlock, expectSlackBlock, MAIL_REPLY, SLACK_THREAD_REPLY } from './support/replying-to.js'
import { archiveSenders, askedAfter, sendCard } from './support/request-sends.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, failureToasts: true })

test.beforeEach(() => {
  declareGmail()
})

test.afterEach(async ({ page, request }) => {
  await page.goto('about:blank')
  await archiveSenders(request)
})

test('on a phone an email reply shows what it answers in the sheet and on the card', async ({ page, request }) => {
  await page.goto('/#settings')
  const { task, card } = await askedAfter(page, request, MAIL_REPLY)
  await expectMailBlock(card)
  await expectFitsPhone(page, 'a reply notification with what it answers')
  await card.screenshot({ path: test.info().outputPath('replying-mail-notice-phone.png') })
  await page.keyboard.press('Escape')
  await page.goto(`/#agents/${task.id}`)
  await expectMailBlock(sendCard(page))
  await expectFitsPhone(page, 'a reply card with what it answers')
})

test('on a phone a Slack thread reply shows the thread it answers', async ({ page, request }) => {
  await page.goto('/#settings')
  const { task, card } = await askedAfter(page, request, SLACK_THREAD_REPLY)
  await expectSlackBlock(card)
  await expectFitsPhone(page, 'a Slack reply notification with what it answers')
  await card.screenshot({ path: test.info().outputPath('replying-slack-notice-phone.png') })
  await page.keyboard.press('Escape')
  await page.goto(`/#agents/${task.id}`)
  const chat = sendCard(page)
  await expectSlackBlock(chat)
  await expectFitsPhone(page, 'a Slack reply card with what it answers')
  await chat.screenshot({ path: test.info().outputPath('replying-slack-card-phone.png') })
})
