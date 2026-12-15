import { expect, test } from './support/fixtures.js'
import { healthSheet, openStatus, reachStatusItem, statusItemHint } from './support/frame.js'
import { FAILING_PUSH, servePushHealth } from './support/push-health.js'

test('push failing on every device for a day warns in the status bar and opens Notifications', async ({ page }) => {
  await servePushHealth(page, FAILING_PUSH)
  await page.goto('/#agents')

  const item = await reachStatusItem(page, 'Push failing')
  await expect(item).toHaveAttribute('data-tone', 'warning')
  const hint = await statusItemHint(page, item)
  await expect(hint).toContainText('No device has taken a push notification for 1d.')
  await expect(hint).toContainText('Last answer: The push service had a problem (503)')
  await item.click()
  await expect(page).toHaveURL(/#settings\/notifications$/)
})

test('push that reaches a device does not warn', async ({ page }) => {
  const system = page.waitForResponse((res) => res.url().endsWith('/api/system') && res.ok())
  await page.goto('/#agents')
  await system
  await openStatus(page)
  await expect(healthSheet(page).getByRole('status', { name: 'API up' })).toBeVisible()
  await expect(healthSheet(page).getByRole('button', { name: /^Push/ })).toHaveCount(0)
})
