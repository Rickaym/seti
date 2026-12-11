import { serveLimits } from './support/account-limits.js'
import { expect, test } from './support/fixtures.js'
import { healthButton, healthSheet } from './support/frame.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'

for (const layout of ['calm', 'classic'] as const) {
  test.describe(`in the ${layout} layout`, () => {
    test.use({ layout })

    test('the Accounts card fits a phone, one account to a row, with Refresh in reach', async ({ page }) => {
      const served = await serveLimits(page)
      await page.goto('/#settings/usage')
      const card = page.getByRole('main').getByRole('region', { name: 'Accounts', exact: true })
      const home = card.getByRole('region', { name: 'Home' })
      const work = card.getByRole('region', { name: 'Work' })
      await expect(home.getByRole('meter', { name: 'Home Weekly' })).toHaveAttribute('aria-valuenow', '92')
      const [above, below] = await Promise.all([home.boundingBox(), work.boundingBox()])
      expect(above?.x).toBe(below?.x)
      expect(above?.y ?? 0).toBeLessThan(below?.y ?? 0)
      await expect(card.getByRole('region', { name: 'openai' })).toContainText('no plan limits for an API key')
      await expectFitsPhone(page, 'the Accounts card')

      const refresh = card.getByRole('button', { name: 'Refresh' })
      await expectTouchTarget(refresh, 'Refresh')
      await refresh.tap()
      await expect.poll(served.refreshes).toBe(1)
    })
  })
}

test.describe('the plan meter on a phone', () => {
  test.use({ layout: 'calm' })

  test('Status shows the fullest window of another account beside the login in use', async ({ page }) => {
    await serveLimits(page)
    await page.goto('/')
    await healthButton(page).click()
    const meter = healthSheet(page).getByLabel(/^Claude account/)
    await expect(meter).toHaveAccessibleName(/; Home weekly 92%$/)
    await expect(meter.getByTestId('usage-bar').last()).toHaveAttribute('data-account', 'claude:home')
    await expectFitsPhone(page, 'Status with the plan meter')
  })
})
