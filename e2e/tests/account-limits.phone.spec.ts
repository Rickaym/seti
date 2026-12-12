import { serveLimits } from './support/account-limits.js'
import { expect, test } from './support/fixtures.js'
import { reachStatusItem } from './support/frame.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'

test('each saved login fits a phone with its usage bars, and Refresh is in reach', async ({ page }) => {
  const served = await serveLimits(page)
  await page.goto('/#settings/runtimes')
  const logins = page.getByRole('main').getByRole('region', { name: 'Saved logins' })
  const home = logins.getByTestId('saved-login').filter({ hasText: 'Home' })
  await home.scrollIntoViewIfNeeded()
  await expect(home.getByRole('meter', { name: 'Home Weekly' })).toHaveAttribute('aria-valuenow', '92')
  const [fiveHour, weekly] = await Promise.all([
    home.getByRole('meter', { name: 'Home 5-hour' }).boundingBox(),
    home.getByRole('meter', { name: 'Home Weekly' }).boundingBox(),
  ])
  expect(fiveHour?.x, 'one window to a line').toBe(weekly?.x)
  expect(fiveHour?.y ?? 0).toBeLessThan(weekly?.y ?? 0)
  await expect(logins.getByTestId('saved-login').filter({ hasText: 'Spare' })).toContainText('No usage read yet')
  await expectFitsPhone(page, 'saved logins with their usage')

  const refresh = logins.getByRole('button', { name: 'Refresh' })
  await expectTouchTarget(refresh, 'Refresh')
  await refresh.tap()
  await expect.poll(served.refreshes).toBe(1)
})

test.describe('the plan meter on a phone', () => {
  test('Status shows the fullest window of another account beside the login in use', async ({ page }) => {
    await serveLimits(page)
    await page.goto('/')
    const meter = await reachStatusItem(page, /^Claude account/)
    await expect(meter).toHaveAccessibleName(/; Home weekly 92%$/)
    await expect(meter.getByTestId('usage-bar').last()).toHaveAttribute('data-account', 'claude:home')
    await expectFitsPhone(page, 'Status with the plan meter')
  })
})
