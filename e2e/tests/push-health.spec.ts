import { expect, test } from './support/fixtures.js'
import { FAILING_PUSH, servePushHealth } from './support/push-health.js'

test('push failing on every device for a day warns in the status bar and opens Notifications', async ({ page }) => {
  await servePushHealth(page, FAILING_PUSH)
  await page.goto('/#agents')

  const item = page.getByRole('contentinfo').getByRole('button', { name: 'Push failing' })
  await expect(item).toHaveAttribute('data-tone', 'warning')
  await item.hover()
  const hint = page.getByRole('tooltip')
  await expect(hint).toContainText('No device has taken a push notification for 1d.')
  await expect(hint).toContainText('Last answer: The push service had a problem (503)')
  await item.click()
  await expect(page).toHaveURL(/#settings\/notifications$/)
})

test('push that reaches a device shows nothing in the status bar', async ({ page }) => {
  const system = page.waitForResponse((res) => res.url().endsWith('/api/system') && res.ok())
  await page.goto('/#agents')
  await system
  await expect(page.getByRole('contentinfo').getByRole('group', { name: 'Health' })).toBeVisible()
  await expect(page.getByRole('contentinfo').getByRole('button', { name: 'Push failing' })).toHaveCount(0)
})
