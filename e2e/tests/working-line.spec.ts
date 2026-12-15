import { SAID_CALLS } from './support/fake-steps.js'
import { expect, test } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { expectOpened, expectRows, playSaid } from './support/working-line.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test('the working line says what each command is for, and a row shows the command once opened', async ({
  page,
  request,
}) => {
  const group = await playSaid(page, request)
  const toggle = group.getByRole('button', { name: /Ran 4 commands/ })
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await expectRows(group)

  const rows = group.locator('details')
  for (const n of [0, 2]) {
    const call = SAID_CALLS[n]
    if (call !== undefined) {
      await rows.nth(n).locator('summary').click()
      await expectOpened(rows.nth(n), call)
    }
  }
})
