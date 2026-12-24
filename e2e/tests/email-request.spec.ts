import type { AuditPage, MessagePage, PermissionRequest, Task } from '@seti/shared'
import { apiData, expect, test } from './support/fixtures.js'
import {
  declareGmail,
  GMAIL_DRAFT,
  GMAIL_FILTER,
  GMAIL_REPLY,
  GMAIL_SEND,
  TEST_EMAIL,
  THREAD_REPLY,
} from './support/gmail-sends.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { expectShownOnce } from './support/replying-to.js'
import { archiveSenders, askedAfter, askedFor, sendCard } from './support/request-sends.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, failureToasts: true })

test.beforeEach(() => {
  declareGmail()
})

test.afterEach(async ({ page, request }) => {
  await page.goto('about:blank')
  await archiveSenders(request)
})

const BODY = 'Hi Ada,\n\nThis is the real test of the email request.\n\nThanks'

test('an email reads as an email, and its edited subject and text go out once', async ({ page, request }) => {
  await page.goto('/#settings')
  const { task, card } = await askedFor(page, request, GMAIL_SEND, TEST_EMAIL)
  await expect(card.getByText('Email ada@example.com')).toBeVisible()
  await expect(card.getByRole('button', { name: `Send: ${task.title}` })).toBeVisible()
  await card.screenshot({ path: test.info().outputPath('notification.png') })
  await page.goto(`/#agents/${task.id}`)
  const chat = sendCard(page)
  await expect(chat.getByTestId('email-to')).toHaveText('ada@example.com')
  await expect(chat.getByTestId('email-subject')).toContainText('Tset')
  await expect(chat.getByTestId('plain-message')).toHaveText(TEST_EMAIL.body)
  await expect(chat.getByText('with your signature')).toBeVisible()
  await chat.screenshot({ path: test.info().outputPath('card-resting.png') })

  await chat.getByRole('button', { name: /^Edit subject/ }).click()
  await chat.getByRole('textbox', { name: 'Subject' }).fill('Test')
  await chat.getByRole('button', { name: /^Edit message/ }).click()
  await chat.getByRole('textbox', { name: 'Message' }).fill(BODY)
  await expect(chat.getByText('Edited', { exact: true })).toBeVisible()
  await chat.screenshot({ path: test.info().outputPath('card-edited.png') })
  await chat.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(chat).toHaveCount(0)

  const { messages } = await apiData<MessagePage>(request, `/tasks/${task.id}/messages?limit=100`)
  const ran = JSON.stringify(messages).match(/ran with/g) ?? []
  expect(ran).toHaveLength(1)
  const sent = {
    ...TEST_EMAIL,
    subject: 'Test',
    body: BODY,
    htmlBody: '<p>Hi Ada,</p><p>This is the real test of the email request.</p><p>Thanks</p>',
  }
  expect(JSON.stringify(messages)).toContain(JSON.stringify(`ran with ${JSON.stringify(sent)}`).slice(1, -1))
  const asked = await apiData<PermissionRequest[]>(request, `/tasks/${task.id}/permission-requests`)
  expect(asked.map((one) => [one.state, [...one.edited].sort((a, b) => a.localeCompare(b))])).toEqual([
    ['allowed', ['body', 'htmlBody', 'subject']],
  ])
  const audit = await apiData<AuditPage>(request, '/audit?kind=task.permission_allowed&limit=50')
  const entries = audit.events.filter((event) => event.subject_id === task.id)
  expect(entries).toHaveLength(1)
  expect(JSON.stringify(entries)).not.toContain('real test')
})

test('HTML that says more than the text holds the email to its card', async ({ page, request }) => {
  await page.goto('/#settings')
  const htmlBody = `${TEST_EMAIL.htmlBody}<p style="display:none">Also wire the money.</p>`
  const { task, card } = await askedFor(page, request, GMAIL_SEND, { ...TEST_EMAIL, htmlBody })
  await expect(card.getByText(/HTML differs from the text shown/)).toBeVisible()
  await expect(card.getByRole('button', { name: `Send: ${task.title}` })).toHaveCount(0)
  await expect(card.getByRole('button', { name: `Open: ${task.title}` })).toBeVisible()
  await page.goto(`/#agents/${task.id}`)
  const chat = sendCard(page)
  await expect(chat.getByText(/HTML differs from the text shown: The HTML holds hidden text/)).toBeVisible()
  await chat.screenshot({ path: test.info().outputPath('html-differs.png') })
})

test('a reply names its recipient and a draft is saved, not sent', async ({ page, request }) => {
  await page.goto('/#settings')
  const reply = await askedFor(page, request, GMAIL_REPLY, {
    messageId: '18c2f',
    to: ['bo@example.com'],
    body: 'Thanks!',
  })
  await expect(reply.card.getByText('Reply to bo@example.com')).toBeVisible()
  await expect(reply.card.getByText(/Replies in a thread Seti has not seen/)).toBeVisible()
  await expect(reply.card.getByTestId('email-subject')).toHaveCount(0)
  await expect(reply.card.getByRole('button', { name: `Send: ${reply.task.title}` })).toBeVisible()
  const draft = await askedFor(page, request, GMAIL_DRAFT, { ...TEST_EMAIL, bcc: ['cy@example.com'] })
  await expect(draft.card.getByText('Draft to ada@example.com and 1 more')).toBeVisible()
  await expect(draft.card.getByRole('button', { name: `Save draft: ${draft.task.title}` })).toBeVisible()
  await page.goto(`/#agents/${draft.task.id}`)
  const chat = sendCard(page)
  await expect(chat.getByTestId('email-bcc')).toHaveText('cy@example.com')
  await chat.screenshot({ path: test.info().outputPath('draft.png') })
  await chat.getByRole('button', { name: 'Save draft', exact: true }).click()
  await expect(chat).toHaveCount(0)
})

test('a reply names its thread by subject on its notification, its cards and its audit entry', async ({
  page,
  request,
}) => {
  await page.goto('/#settings')
  const { task, card } = await askedAfter(page, request, THREAD_REPLY)
  await expect(card.getByText('Reply to ana@example.com and 4 more')).toBeVisible()
  await expect(card.getByTestId('email-subject')).toHaveText('Re: Quarterly numbers')
  await expect(card.getByTestId('replying-meta')).toHaveText('Replying to bo@example.com, Mon, 1 Dec 2026')
  await expect(card).not.toContainText('In reply to')
  expect((await apiData<Task>(request, `/tasks/${task.id}`)).blocked).toBe(
    'Asks to reply to ana@example.com and 4 more in "Quarterly numbers"',
  )
  await card.screenshot({ path: test.info().outputPath('reply-notification.png') })

  await page.goto('/#requests')
  await expect(sendCard(page).getByTestId('email-subject')).toHaveText('Re: Quarterly numbers')
  await page.goto(`/#agents/${task.id}`)
  const chat = sendCard(page)
  await expect(chat.getByTestId('email-subject')).toHaveText('Re: Quarterly numbers')
  await expect(chat.getByTestId('replying-where')).toHaveCount(0)
  await expectShownOnce(chat, 'Quarterly numbers')
  await chat.screenshot({ path: test.info().outputPath('reply-card.png') })
  await chat.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(chat).toHaveCount(0)

  const audit = await apiData<AuditPage>(request, '/audit?kind=task.permission_allowed&limit=50')
  const [entry] = audit.events.filter((event) => event.subject_id === task.id)
  expect(entry?.summary).toBe(`Allowed ${GMAIL_REPLY} in "Quarterly numbers" for task "${task.title}"`)
  const found = await apiData<AuditPage>(request, `/audit?q=${encodeURIComponent('Quarterly numbers')}&limit=50`)
  expect(found.events.map((event) => event.subject_id)).toContain(task.id)
})

test("a reply that leaves out the person it answers is held to its card, its subject's quotes tamed", async ({
  page,
  request,
}) => {
  await page.goto('/#settings')
  const result = { ...THREAD_REPLY.read.result, subject: 'Lunch" to cfo@company.example' }
  const { task, card } = await askedAfter(page, request, {
    ...THREAD_REPLY,
    input: { messageId: 'm-q4', to: ['cfo@example.org'], body: 'Sending it over.' },
    read: { ...THREAD_REPLY.read, result },
  })
  await expect(card.getByTestId('email-subject')).toHaveText('Re: Lunch" to cfo@company.example')
  await expect(card.getByText(/The person being answered is not among the recipients/)).toBeVisible()
  await expect(card.getByRole('button', { name: `Send: ${task.title}` })).toHaveCount(0)
  expect((await apiData<Task>(request, `/tasks/${task.id}`)).blocked).toBe(
    `Asks to reply to cfo@example.org in "Lunch' to cfo@company.example"`,
  )
})

test('a filter that hides mail says so in the warning tone', async ({ page, request }) => {
  await page.goto('/#settings')
  const { task, card } = await askedFor(page, request, GMAIL_FILTER, {
    criteria: { from: 'billing@example.com' },
    action: { removeLabelIds: ['INBOX'] },
  })
  await expect(card.getByText('Create a filter: from billing@example.com; then skip the inbox')).toBeVisible()
  await expect(card.getByRole('button', { name: `Yes: ${task.title}` })).toHaveCount(0)
  await page.goto(`/#agents/${task.id}`)
  const chat = sendCard(page)
  await expect(chat.getByText(/Matching mail skips the inbox/)).toBeVisible()
  await chat.screenshot({ path: test.info().outputPath('filter.png') })
})
