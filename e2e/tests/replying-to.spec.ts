import { expect, test } from './support/fixtures.js'
import { declareGmail } from './support/gmail-sends.js'
import { expectHint } from './support/hint.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import {
  expectMailBlock,
  expectSlackBlock,
  expectThreadStartBlock,
  MAIL_REPLY,
  SLACK_NEW_THREAD_REPLY,
  SLACK_THREAD_REPLY,
  UNREAD_THREAD_REPLY,
} from './support/replying-to.js'
import { archiveSenders, askedAfter, askedFor, sendCard, SLACK_SEND } from './support/request-sends.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, failureToasts: true })

test.beforeEach(() => {
  declareGmail()
})

test.afterEach(async ({ page, request }) => {
  await page.goto('about:blank')
  await archiveSenders(request)
})

test('an email reply shows the message it answers on its notification and its card', async ({ page, request }) => {
  await page.goto('/#settings')
  const { task, card } = await askedAfter(page, request, MAIL_REPLY)
  await expectMailBlock(card)
  await card.screenshot({ path: test.info().outputPath('replying-mail-notice-desktop.png') })

  await page.goto(`/#agents/${task.id}`)
  const chat = sendCard(page)
  await expectMailBlock(chat)
  await chat.screenshot({ path: test.info().outputPath('replying-mail-card-desktop.png') })
})

test('a Slack thread reply shows the newest reply it answers, who started a new thread, and none unread', async ({
  page,
  request,
}) => {
  await page.goto('/#settings')
  const { task, card } = await askedAfter(page, request, SLACK_THREAD_REPLY)
  await expect(card).toContainText('Reply in a thread in #deploys')
  await expectSlackBlock(card)
  await expectHint(page, card.getByTestId('replying-sender'), 'Slack user U0E2ELEE01')
  await card.screenshot({ path: test.info().outputPath('replying-slack-notice-desktop.png') })

  await page.goto(`/#agents/${task.id}`)
  const chat = sendCard(page)
  await expectSlackBlock(chat)
  await chat.screenshot({ path: test.info().outputPath('replying-slack-card-desktop.png') })

  await page.goto('/#settings')
  const started = await askedAfter(page, request, SLACK_NEW_THREAD_REPLY)
  await expectThreadStartBlock(started.card)
  await started.card.screenshot({ path: test.info().outputPath('replying-slack-start-notice-desktop.png') })
  const unread = await askedFor(page, request, SLACK_SEND, UNREAD_THREAD_REPLY)
  await expect(unread.card).toContainText('Reply in a thread in #deploys')
  await expect(unread.card.getByTestId('replying-to')).toHaveCount(0)
})
