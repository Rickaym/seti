import { openAgentSettings } from './support/agent-settings.js'
import { seedDelegates } from './support/delegates.js'
import { expect, test, toasts, unique } from './support/fixtures.js'

test("a lead's settings list its workers with Archive, whatever its Seti control", async ({ page, request }) => {
  const ids = await seedDelegates(unique('Lead with workers'), unique('Worker docs'), unique('Not a worker'))
  expect((await request.patch(`/api/tasks/${ids.lead}`, { data: { seti_control: 'off' } })).ok()).toBe(true)
  await page.goto(`/#agents/${ids.lead}`)
  const team = await openAgentSettings(page, 'Team')
  const workers = team.getByRole('list', { name: 'Workers' })
  await expect(workers.getByRole('listitem')).toHaveCount(1)
  await expect(workers).toContainText('Worker docs')
  await expect(workers).not.toContainText('Not a worker')
  await page.screenshot({ path: test.info().outputPath('lead-workers.png') })
  await workers.getByRole('button', { name: /^Archive / }).click()
  await expect(toasts(page).filter({ hasText: 'Archived "' })).toBeVisible()
  await expect(team.getByRole('list', { name: 'Workers' })).toBeHidden()
  await expect(page.getByRole('main').locator(`[data-task-id="${ids.helper}"]`)).toBeHidden()
})
