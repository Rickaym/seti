import { expect, test } from './support/fixtures.js'
import { declareGmail } from './support/gmail-sends.js'
import { expectHint } from './support/hint.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import {
  CUT_MAIL_REPLY,
  expectMailBlock,
  expectShownOnce,
  expectSlackBlock,
  expectThreadStartBlock,
  LONG_MAIL_REPLY,
  MAIL_REPLY,
  openLongText,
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
  await expectHint(page, card.getByTestId('replying-sender'), 'bo@example.com')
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

test('a long message folds to three lines, opens whole and folds again, and says where Seti cut it', async ({
  page,
  request,
}) => {
  await page.goto('/#settings')
  const { task } = await askedAfter(page, request, LONG_MAIL_REPLY)
  await page.goto(`/#agents/${task.id}`)
  const chat = sendCard(page)
  await expectShownOnce(chat, 'Offsite venue')
  await expect(chat.getByTestId('replying-where')).toHaveCount(0)
  await chat.screenshot({ path: test.info().outputPath('replying-long-folded-desktop.png') })
  const block = await openLongText(chat, async (more) => {
    await more.focus()
    await page.keyboard.press('Enter')
  })
  await chat.screenshot({ path: test.info().outputPath('replying-long-open-desktop.png') })
  await expect(block).not.toContainText('not shown here')
  await block.getByRole('button', { name: 'Show less' }).click()
  await expect(block.getByRole('button', { name: 'Show more' })).toHaveAttribute('aria-expanded', 'false')
  await expect(block.getByRole('region')).toHaveCount(0)

  await page.goto('/#settings')
  const cut = await askedAfter(page, request, CUT_MAIL_REPLY)
  const folded = cut.card.getByTestId('replying-to')
  await expect(folded.getByTestId('replying-excerpt')).not.toContainText('...')
  await folded.getByRole('button', { name: 'Show more' }).click()
  await expect(folded.getByRole('region', { name: 'Message being answered' })).toContainText(
    'The rest of its text is not shown here',
  )
})
