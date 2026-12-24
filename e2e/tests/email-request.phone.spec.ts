import { expect, test } from './support/fixtures.js'
import { declareGmail, GMAIL_DRAFT, GMAIL_REPLY, GMAIL_SEND, TEST_EMAIL, THREAD_REPLY } from './support/gmail-sends.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { archiveSenders, askedAfter, askedFor, sendCard } from './support/request-sends.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, failureToasts: true })

test.beforeEach(() => {
  declareGmail()
})

test.afterEach(async ({ page, request }) => {
  await page.goto('about:blank')
  await archiveSenders(request)
})

test('on a phone an email reads as one in the sheet and its subject edits in place', async ({ page, request }) => {
  await page.goto('/#settings')
  const { task, card } = await askedFor(page, request, GMAIL_SEND, {
    ...TEST_EMAIL,
    to: ['ada@example.com', 'bo@example.com', 'cy@example.com', 'dee@example.com'],
  })
  await expect(card.getByText('Email ada@example.com and 3 more')).toBeVisible()
  await expect(card.getByText('4 recipients')).toBeVisible()
  await expect(card.getByRole('button', { name: `Send: ${task.title}` })).toHaveCount(0)
  await expectFitsPhone(page, 'an email notification')
  await card.screenshot({ path: test.info().outputPath('sheet.png') })
  await page.goto(`/#agents/${task.id}`)
  const chat = sendCard(page)
  await expectTouchTarget(chat.getByRole('button', { name: 'and 1 more' }), 'and 1 more')
  await chat.getByRole('button', { name: 'and 1 more' }).tap()
  await expect(chat.getByTestId('email-to')).toContainText('dee@example.com')
  await expectTouchTarget(chat.getByRole('button', { name: /^Edit subject/ }), 'the subject')
  await chat.getByRole('button', { name: /^Edit subject/ }).tap()
  await chat.getByRole('textbox', { name: 'Subject' }).fill('Test')
  await expect(chat.getByText('Edited', { exact: true })).toBeVisible()
  await expectFitsPhone(page, 'an edited email card')
  await chat.screenshot({ path: test.info().outputPath('card-edited-phone.png') })
  await chat.getByRole('button', { name: 'Send', exact: true }).tap()
  await expect(chat).toHaveCount(0)
})

test('on a phone a reply and a draft show their answers in the sheet', async ({ page, request }) => {
  await page.goto('/#settings')
  const reply = await askedFor(page, request, GMAIL_REPLY, {
    messageId: '18c2f',
    to: ['bo@example.com'],
    body: 'Thanks!',
  })
  await expect(reply.card.getByRole('button', { name: `Send: ${reply.task.title}` })).toBeVisible()
  const draft = await askedFor(page, request, GMAIL_DRAFT, TEST_EMAIL)
  await expect(draft.card.getByRole('button', { name: `Save draft: ${draft.task.title}` })).toBeVisible()
  await expectFitsPhone(page, 'email notifications')
})

test("on a phone a reply's thread shows by subject in the bar, the sheet and the card", async ({ page, request }) => {
  await page.goto('/#settings')
  const { task, card } = await askedAfter(page, request, THREAD_REPLY)
  await expect(card.getByTestId('email-subject')).toHaveText('Re: Quarterly numbers')
  await expect(card.getByTestId('replying-meta')).toHaveText('Replying to bo@example.com, Mon, 1 Dec 2026')
  await expectFitsPhone(page, 'a reply notification')
  await card.screenshot({ path: test.info().outputPath('reply-sheet.png') })
  await page.keyboard.press('Escape')
  await expect(
    page.locator('[data-notice-bar]').getByRole('button', { name: /and 4 more in "Quarterly numbers"$/ }),
  ).toBeVisible()
  await page.goto(`/#agents/${task.id}`)
  const chat = sendCard(page)
  await expect(chat.getByTestId('email-subject')).toHaveText('Re: Quarterly numbers')
  await expectFitsPhone(page, 'a reply card')
})
