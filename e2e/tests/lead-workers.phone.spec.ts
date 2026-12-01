import { openAgentSettings } from './support/agent-settings.js'
import { seedDelegates } from './support/delegates.js'
import { expect, test, toasts, unique } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'

test("a phone shows a lead's workers in its settings and archives one with a tap", async ({ page }) => {
  const ids = await seedDelegates(unique('Phone lead'), unique('Phone worker'), unique('Phone other'))
  await page.goto(`/#agents/${ids.lead}`)
  const team = await openAgentSettings(page, 'Team')
  const workers = team.getByRole('list', { name: 'Workers' })
  await expect(workers).toContainText('Phone worker')
  await workers.scrollIntoViewIfNeeded()
  await expectFitsPhone(page, "a lead's workers in its settings")
  await page.screenshot({ path: test.info().outputPath('lead-workers-phone.png') })
  const archive = workers.getByRole('button', { name: /^Archive / })
  expect((await archive.boundingBox())?.height).toBeGreaterThanOrEqual(44)
  await archive.tap()
  await expect(toasts(page).filter({ hasText: 'Archived "' })).toBeVisible()
  await expect(team.getByRole('list', { name: 'Workers' })).toBeHidden()
})
