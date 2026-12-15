import { expect, test } from './support/fixtures.js'
import { healthSheet, reachStatusItem, statusItemHint } from './support/frame.js'
import { FAILED_CANARY, serveCanary, UNAVAILABLE_CANARY } from './support/launch-canary.js'

test('a failed launch check turns the sandbox item red with its reason and opens Sandbox', async ({ page }) => {
  await serveCanary(page, FAILED_CANARY)
  await page.goto('/#agents')

  const item = await reachStatusItem(page, 'Agents cannot start')
  await expect(item).toHaveAttribute('data-tone', 'danger')
  const hint = await statusItemHint(page, item)
  await expect(hint).toContainText(
    `Launch check failed after the upgrade: "Fix the login bug": /bin/claude exited 1: bwrap: Can't mkdir parents`,
  )
  await item.click()
  await expect(page).toHaveURL(/#settings\/sandbox$/)
})

test('a host without bubblewrap says the sandbox is unavailable as a plain line', async ({ page }) => {
  await serveCanary(page, UNAVAILABLE_CANARY)
  await page.goto('/#agents')

  const item = await reachStatusItem(page, 'Sandbox on')
  await expect(item).not.toHaveAttribute('data-tone', 'danger')
  await expect(item).not.toHaveAttribute('data-tone', 'warning')
  const hint = await statusItemHint(page, item)
  await expect(hint).toContainText('Sandbox unavailable when Seti started: bubblewrap is not installed.')
  await expect(healthSheet(page).getByRole('button', { name: 'Agents cannot start' })).toHaveCount(0)
})
