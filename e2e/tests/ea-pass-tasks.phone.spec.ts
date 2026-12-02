import type { APIRequestContext } from '@playwright/test'
import type { EaSettings } from '@seti/shared'
import { apiData, expect, test } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'

const setPassing = async (request: APIRequestContext, on: boolean) => {
  expect((await request.put('/api/ea/settings/pass-tasks-on', { data: { on } })).ok()).toBe(true)
}

test.beforeEach(async ({ request }) => setPassing(request, false))
test.afterEach(async ({ request }) => setPassing(request, false))

test('the pass tasks on switch fits a phone and turns on with a tap', async ({ page, request }) => {
  await page.goto('/#settings/ea')
  const card = page.getByRole('main').getByRole('region', { name: 'Inbox' })
  const toggle = card.getByRole('button', { name: 'Pass on' })
  await toggle.scrollIntoViewIfNeeded()
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  expect((await toggle.boundingBox())?.height).toBeGreaterThanOrEqual(44)
  await expectFitsPhone(page, 'EA page with pass tasks on off')
  await page.screenshot({ path: test.info().outputPath('phone-pass-tasks-off.png') })
  await toggle.tap()
  await expect.poll(async () => (await apiData<EaSettings>(request, '/ea/settings')).pass_tasks_on).toBe(true)
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
})
