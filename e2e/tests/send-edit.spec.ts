import type { AuditPage, MessagePage, PermissionRequest } from '@seti/shared'
import { SLACK_CHANNEL } from './support/fake-permission.js'
import { apiData, expect, test } from './support/fixtures.js'
import { expectHint } from './support/hint.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { archiveSenders, askedFor, sendCard, SLACK_SEND } from './support/request-sends.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, failureToasts: true })

test.afterEach(async ({ page, request }) => {
  await page.goto('about:blank')
  await archiveSenders(request)
})

const TYPO = 'Deploy 482 is lvie on staging.'
const FIXED = 'Deploy 482 is live on staging.'

/** What the stand-in agent's tool result says it ran, as it appears inside the transcript's JSON. */
const ranWith = (message: string) =>
  JSON.stringify(`ran with ${JSON.stringify({ channel_id: SLACK_CHANNEL, message })}`).slice(1, -1)

test('a word fixed in the quoted message goes out once with Send, and the record says it was edited', async ({
  page,
  request,
}) => {
  await page.goto('/#settings')
  const { task } = await askedFor(page, request, SLACK_SEND, { channel_id: SLACK_CHANNEL, message: TYPO })
  await page.goto(`/#agents/${task.id}`)
  const chat = sendCard(page)
  await expect(chat.getByTestId('plain-message')).toHaveText(TYPO)
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await chat.screenshot({ path: test.info().outputPath(`card-resting-${scheme}.png`) })
  }
  await chat.getByRole('button', { name: /^Edit message/ }).click()
  const box = chat.getByRole('textbox', { name: 'Message' })
  await expect(box).toBeFocused()
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await chat.screenshot({ path: test.info().outputPath(`card-focused-${scheme}.png`) })
  }
  await box.fill(FIXED)
  await expect(chat.getByText('Edited', { exact: true })).toBeVisible()
  await expect(chat.getByRole('button', { name: 'Send', exact: true })).toBeVisible()
  await expect(chat.getByRole('button', { name: 'No', exact: true })).toBeVisible()
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await chat.screenshot({ path: test.info().outputPath(`card-edited-${scheme}.png`) })
  }
  await box.press('Enter')
  await expect(box).toHaveValue(`${FIXED}\n`)
  await box.press('Backspace')
  await chat.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(chat).toHaveCount(0)
  await expect(page.getByRole('main')).toContainText('You edited the message before it was sent.')

  const { messages } = await apiData<MessagePage>(request, `/tasks/${task.id}/messages?limit=100`)
  const ran = JSON.stringify(messages).match(/ran with/g) ?? []
  expect(ran).toHaveLength(1)
  expect(JSON.stringify(messages)).toContain(ranWith(FIXED))
  const asked = await apiData<PermissionRequest[]>(request, `/tasks/${task.id}/permission-requests`)
  expect(asked.map((one) => [one.state, one.edited])).toEqual([['allowed', ['message']]])
  const audit = await apiData<AuditPage>(request, '/audit?kind=task.permission_allowed&limit=50')
  const entries = audit.events.filter((event) => event.subject_id === task.id)
  expect(entries).toHaveLength(1)
  expect(entries[0]).toMatchObject({
    summary: expect.stringContaining('with message edited'),
    detail: { edited: ['message'], edited_lengths: ['message: 30 to 30 characters'] },
  })
  expect(JSON.stringify(entries)).not.toContain('is live')
})

test('Reset restores the agent text, and an empty message cannot be sent', async ({ page, request }) => {
  await page.goto('/#settings')
  const { task } = await askedFor(page, request, SLACK_SEND, { channel_id: SLACK_CHANNEL, message: TYPO })
  await page.goto(`/#agents/${task.id}`)
  const chat = sendCard(page)
  await chat.getByRole('button', { name: /^Edit message/ }).click()
  const box = chat.getByRole('textbox', { name: 'Message' })
  await box.fill('')
  await expect(chat.getByRole('alert')).toHaveText('A message cannot be empty')
  await expect(chat.getByRole('button', { name: 'Send', exact: true })).toBeDisabled()
  await chat.getByRole('button', { name: 'Reset' }).click()
  await expect(chat.getByText('Edited', { exact: true })).toHaveCount(0)
  await expect(chat.getByTestId('plain-message')).toHaveText(TYPO)
  await chat.getByRole('button', { name: /^Edit message/ }).click()
  await box.fill(`${TYPO} @here`)
  await expect(chat).toContainText('Your edit notifies everyone in the channel')
  await box.press('Control+Enter')
  await expect(chat).toHaveCount(0)
  const asked = await apiData<PermissionRequest[]>(request, `/tasks/${task.id}/permission-requests`)
  expect(asked.map((one) => one.state)).toEqual(['allowed'])
})

test('a notification takes the edit in place and Send; a broadcast the edit adds waits for the card', async ({
  page,
  request,
}) => {
  await page.goto('/#settings')
  const { task, card } = await askedFor(page, request, SLACK_SEND, { channel_id: SLACK_CHANNEL, message: TYPO })
  const send = card.getByRole('button', { name: `Send: ${task.title}` })
  await card.getByRole('button', { name: /^Edit message/ }).click()
  const box = card.getByRole('textbox', { name: 'Message' })
  await box.fill(`${FIXED} @here`)
  await expect(send).toHaveAttribute('aria-disabled', 'true')
  await expectHint(page, send, 'Your edit notifies everyone in the channel; open the request to send it')
  await box.fill(FIXED)
  await expect(send).toHaveAttribute('aria-disabled', 'false')
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await card.screenshot({ path: test.info().outputPath(`notice-edited-${scheme}.png`) })
  }
  await send.click()
  await expect(card).toHaveCount(0)
  const { messages } = await apiData<MessagePage>(request, `/tasks/${task.id}/messages?limit=100`)
  expect(JSON.stringify(messages)).toContain(ranWith(FIXED))
})
