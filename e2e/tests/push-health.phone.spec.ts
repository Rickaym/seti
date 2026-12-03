import { expect, test } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { FAILING_PUSH, servePushHealth } from './support/push-health.js'

test('on a phone failing push turns Health amber and its row opens Notifications', async ({ page }) => {
  await servePushHealth(page, FAILING_PUSH)
  await page.goto('/#agents')

  const health = page.getByRole('contentinfo').getByRole('button', { name: /^Health:/ })
  await expect(health).toHaveAttribute('data-tone', 'warning')
  await health.tap()
  const sheet = page.getByRole('dialog', { name: 'Health' })
  const row = sheet.getByRole('button', { name: 'Push failing' })
  await expect(row).toContainText('No device has taken a push notification for 1d.')
  await expectFitsPhone(page, 'the Health sheet with failing push')
  await row.tap()
  await expect(page).toHaveURL(/#settings\/notifications$/)
})
