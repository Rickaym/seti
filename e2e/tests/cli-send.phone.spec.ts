import type { PermissionRequest } from '@seti/shared'
import { apiData, expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { addRule, archiveSenders, askedFor, sendCard } from './support/request-sends.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, failureToasts: true })

test.afterEach(async ({ page, request }) => {
  await page.goto('about:blank')
  await archiveSenders(request)
})

test('on a phone a marked sender command reads as a message, and a tap edits its message', async ({
  page,
  request,
}) => {
  const remove = await addRule(request, 'ask', 'Bash(chat-cli send:*)')
  try {
    await page.goto('/#settings')
    const command = "chat-cli send --to ops-room --message 'The bulid is green'"
    const { task } = await askedFor(page, request, 'Bash', { command })
    await page.goto(`/#agents/${task.id}`)
    const chat = sendCard(page)
    await expect(chat).toContainText('chat-cli send to ops-room')
    const edit = chat.getByRole('button', { name: /^Edit message/ })
    await expectTouchTarget(edit, 'the quoted message')
    await edit.tap()
    await chat.getByRole('textbox', { name: 'Message' }).fill('The build is green')
    await expectFitsPhone(page, 'an edited sender command')
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme })
      await chat.screenshot({ path: test.info().outputPath(`cli-send-phone-${scheme}.png`) })
    }
    await chat.getByRole('button', { name: 'Send', exact: true }).tap()
    await expect(chat).toHaveCount(0)
    const asked = await apiData<PermissionRequest[]>(request, `/tasks/${task.id}/permission-requests`)
    expect(asked.map((one) => [one.state, one.edited])).toEqual([['allowed', ['command']]])
  } finally {
    await remove()
  }
})
