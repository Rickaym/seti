import type { PermissionRequest } from '@seti/shared'
import { apiData, expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { archiveSenders, askedFor, sendCard } from './support/request-sends.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, failureToasts: true })

test.afterEach(async ({ page, request }) => {
  await page.goto('about:blank')
  await archiveSenders(request)
})

test('on a phone a send of an unknown server reads as a message, and a tap edits it in place', async ({
  page,
  request,
}) => {
  await page.goto('/#settings')
  const { task } = await askedFor(page, request, 'mcp__team_chat__send_message', {
    chat_id: 'ops-room',
    text: 'The bulid is green.',
  })
  await page.goto(`/#agents/${task.id}`)
  const chat = sendCard(page)
  await expect(chat.getByTestId('plain-reading')).toHaveText(
    'Read as a message to ops-room; Seti does not know this server',
  )
  const edit = chat.getByRole('button', { name: /^Edit message/ })
  await expectTouchTarget(edit, 'the quoted message')
  await edit.tap()
  await chat.getByRole('textbox', { name: 'Message' }).fill('The build is green.')
  await expectFitsPhone(page, 'an edited send of an unknown server')
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await chat.screenshot({ path: test.info().outputPath(`generic-send-phone-${scheme}.png`) })
  }
  await chat.getByRole('button', { name: 'Send', exact: true }).tap()
  await expect(chat).toHaveCount(0)
  const asked = await apiData<PermissionRequest[]>(request, `/tasks/${task.id}/permission-requests`)
  expect(asked.map((one) => [one.state, one.edited])).toEqual([['allowed', ['text']]])
})
