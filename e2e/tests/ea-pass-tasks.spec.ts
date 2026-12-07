import type { APIRequestContext } from '@playwright/test'
import type { AuditPage, EaSettings } from '@seti/shared'
import { apiData, expect, test } from './support/fixtures.js'

const setPassing = async (request: APIRequestContext, on: boolean) => {
  expect((await request.put('/api/ea/settings/pass-tasks-on', { data: { on } })).ok()).toBe(true)
}

test.beforeEach(async ({ request }) => setPassing(request, false))
test.afterEach(async ({ request }) => setPassing(request, false))

test('pass tasks on starts off and the user turns it on from the EA page', async ({ page, request }) => {
  await page.goto('/#settings/ea')
  const card = page.getByRole('main').getByRole('region', { name: 'Inbox' })
  const toggle = card.getByRole('switch', { name: 'Pass on' })
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  await expect(card).toContainText('always wait for your yes')
  await toggle.hover()
  await expect(page.getByRole('tooltip')).toContainText('to the fitting agent without asking first')
  await card.screenshot({ path: test.info().outputPath('pass-tasks-off.png') })

  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-checked', 'true')
  await expect.poll(async () => (await apiData<EaSettings>(request, '/ea/settings')).pass_tasks_on).toBe(true)
  const audit = await apiData<AuditPage>(request, '/audit?kind=ea.pass_tasks_on&limit=1')
  expect(audit.events[0]).toMatchObject({ summary: 'EA passes tasks on without asking' })
  await card.screenshot({ path: test.info().outputPath('pass-tasks-on.png') })
})
