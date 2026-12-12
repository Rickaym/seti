import { expect, test } from './support/fixtures.js'
import { healthSheet, reachHealthButton } from './support/frame.js'
import { FAILED_CANARY, serveCanary } from './support/launch-canary.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'

test('on a phone a failed launch check turns Health red and its row gives the reason', async ({ page }) => {
  await serveCanary(page, FAILED_CANARY)
  await page.goto('/#agents')

  const health = await reachHealthButton(page)
  await expect(health).toHaveAttribute('data-tone', 'danger')
  await health.tap()
  const row = healthSheet(page).getByRole('button', { name: 'Agents cannot start' })
  await expect(row).toContainText('Launch check failed after the upgrade: "Fix the login bug"')
  await expectTouchTarget(row, 'the failed launch check row')
  await expectFitsPhone(page, 'the health sheet with a failed launch check')
  await row.tap()
  await expect(page).toHaveURL(/#settings\/sandbox$/)
})
