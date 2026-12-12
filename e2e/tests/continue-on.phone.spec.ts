import { openModelMenu, runtimeMovePicker, seedIdleCodexAgent } from './support/continue-on.js'
import { expect, test, toasts, unique } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { transcript } from './support/restart.js'
import { tapOption } from './support/select.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test('in the Calm layout the model menu moves the agent on a phone', async ({ page }) => {
  const id = await seedIdleCodexAgent(unique('Calm move on a phone'))
  await page.goto(`/#agents/${id}`)
  const menu = await openModelMenu(page, true)
  const picker = runtimeMovePicker(menu)
  await expectTouchTarget(picker)
  await expectTouchTarget(menu.getByRole('button', { name: 'Session settings' }))
  await expectFitsPhone(page, 'the model menu')
  await tapOption(picker, 'Default model')
  const dialog = page.getByRole('dialog', { name: 'Continue on Claude Code' })
  await expect(dialog).toContainText('The conversation stays here.')
  await dialog.getByRole('button', { name: 'Move', exact: true }).tap()
  await expect(toasts(page).filter({ hasText: 'Continues on Claude Code' })).toBeVisible()
  await expect(transcript(page)).toContainText('Continued on Claude Code')
})
