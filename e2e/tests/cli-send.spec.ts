import type { MessagePage, PermissionRequest } from '@seti/shared'
import { apiData, expect, test } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { addRule, archiveSenders, askedFor, sendCard } from './support/request-sends.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, failureToasts: true })

test.afterEach(async ({ page, request }) => {
  await page.goto('about:blank')
  await archiveSenders(request)
})

const RULE = 'Bash(chat-cli send:*)'
const COMMAND = "chat-cli send --to ops-room --message 'The bulid is green' --quiet"
const EDITED = "chat-cli send --to ops-room --message 'The build is green, it'\\''s out' --quiet"

test('a command an Ask rule marks as a sender reads as a message, and its edit rewrites one argument', async ({
  page,
  request,
}) => {
  const remove = await addRule(request, 'ask', RULE)
  try {
    await page.goto('/#settings')
    const { task } = await askedFor(page, request, 'Bash', { command: COMMAND })
    await page.goto(`/#agents/${task.id}`)
    const chat = sendCard(page)
    await expect(chat).toContainText('chat-cli send to ops-room')
    await expect(chat.getByTestId('plain-reading')).toHaveText(
      `Read as a message to ops-room; your Ask rule ${RULE} marks this command as a sender`,
    )
    await expect(chat.getByTestId('plain-message')).toHaveText('The bulid is green')
    await expect(chat.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0)
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme })
      await chat.screenshot({ path: test.info().outputPath(`cli-send-${scheme}.png`) })
    }
    await chat.getByRole('button', { name: /^Edit message/ }).click()
    await chat.getByRole('textbox', { name: 'Message' }).fill("The build is green, it's out")
    await chat.getByRole('button', { name: 'Send', exact: true }).click()
    await expect(chat).toHaveCount(0)

    const { messages } = await apiData<MessagePage>(request, `/tasks/${task.id}/messages?limit=100`)
    const text = JSON.stringify(messages)
    expect(text.match(/ran with/g) ?? []).toHaveLength(1)
    expect(text).toContain(JSON.stringify(`ran with ${JSON.stringify({ command: EDITED })}`).slice(1, -1))
    const asked = await apiData<PermissionRequest[]>(request, `/tasks/${task.id}/permission-requests`)
    expect(asked.map((one) => [one.state, one.edited])).toEqual([['allowed', ['command']]])
  } finally {
    await remove()
  }
})

test('a marked command that is not one plain call shows as written and says why it cannot be edited', async ({
  page,
  request,
}) => {
  const remove = await addRule(request, 'ask', RULE)
  try {
    await page.goto('/#settings')
    const { task } = await askedFor(page, request, 'Bash', { command: 'chat-cli send --to ops-room -m "$(date)"' })
    await page.goto(`/#agents/${task.id}`)
    const chat = sendCard(page)
    await expect(chat.getByTestId('plain-reading')).toHaveText(
      'Not read as a message, so its text cannot be edited here: it expands a variable or a substitution',
    )
    await expect(chat.getByRole('button', { name: /^Edit message/ })).toHaveCount(0)
    await expect(chat.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0)
    await expect(chat.getByRole('button', { name: 'Allow', exact: true })).toBeVisible()
  } finally {
    await remove()
  }
})
