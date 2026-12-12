import { expect, test } from './support/fixtures.js'
import { healthButton, healthSheet, menuButton } from './support/frame.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { FAILING_PUSH, servePushHealth } from './support/push-health.js'

test('on a phone failing push turns Status amber and its row opens Notifications', async ({ page }) => {
  await servePushHealth(page, FAILING_PUSH)
  await page.goto('/#agents')
  await menuButton(page).tap()

  const health = healthButton(page)
  await expect(health).toHaveAttribute('data-tone', 'warning')
  await health.tap()
  const sheet = healthSheet(page)
  const row = sheet.getByRole('button', { name: 'Push failing' })
  await expect(row).toContainText('No device has taken a push notification for 1d.')
  await expectFitsPhone(page, 'the Status sheet with failing push')
  await row.tap()
  await expect(page).toHaveURL(/#settings\/notifications$/)
})
