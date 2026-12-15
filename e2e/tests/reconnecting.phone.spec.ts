import { expect, test, toasts } from './support/fixtures.js'
import { healthSheet, menu, menuButton, reachStatusTool, statusBar } from './support/frame.js'
import { DROPPED_REQUEST, loseLink, runClockUntil, seedListedAgent } from './support/lost-link.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { quietHealth } from './support/status-health.js'

test.use({ allowedConsoleErrors: [DROPPED_REQUEST] })

test('a lost link on a phone shows one Reconnecting tile under More, with no toast and the list kept', async ({
  page,
}) => {
  const title = await seedListedAgent()
  await quietHealth(page)
  await page.clock.install()
  await page.goto('/#agents')
  const agent = page.getByText(title).first()
  const agentsTab = page.getByRole('navigation', { name: 'Tabs' }).getByRole('button', { name: /^Agents/ })
  await expect(agent).toBeVisible()
  const health = await reachStatusTool(page)
  await expect(
    menu(page).getByRole('navigation', { name: 'Tools' }).getByRole('button', { name: 'Settings' }),
  ).toBeVisible()
  await expect(health).toHaveCount(0)

  const restore = await loseLink(page)
  for (let round = 0; round < 6; round += 1) {
    await page.clock.runFor(5000)
  }
  await expect(health).toHaveAccessibleName('Reconnecting')
  await expect(health).toContainText('Reconnecting')
  await expect(health).toHaveAttribute('data-tone', 'muted')
  await expect(statusBar(page).getByText('Reconnecting')).toHaveCount(0)
  await expect(toasts(page)).toHaveCount(0)
  await expectFitsPhone(page, 'reconnecting')

  await health.tap()
  const row = healthSheet(page).getByRole('status', { name: 'API reconnecting' })
  await expect(row).toContainText('The Seti server is not answering.')
  await expect(row).toHaveAttribute('data-tone', 'muted')
  await expectFitsPhone(page, 'Status sheet while reconnecting')
  await page.keyboard.press('Escape')
  await agentsTab.tap()
  await expect(agent).toBeVisible()

  await restore()
  await menuButton(page).tap()
  await runClockUntil(page, async () => expect(health).toHaveCount(0, { timeout: 1000 }))
  await expect(toasts(page)).toHaveCount(0)
  await agentsTab.tap()
  await expect(agent).toBeVisible()
})

test('a lost link on a phone marks the sky strip while it reconnects, until the link is back', async ({ page }) => {
  const title = await seedListedAgent()
  await page.clock.install()
  await page.goto('/#agents')
  const agent = page.getByText(title).first()
  await expect(agent).toBeVisible()
  const mark = page.locator('[data-slot="sky-status"] [data-slot="health-dot"]')
  await expect(mark).toHaveCount(0)

  const restore = await loseLink(page)
  await runClockUntil(page, async () => expect(mark).toBeVisible({ timeout: 1000 }))
  await expect(mark).toHaveAccessibleName(/^Status: reconnecting/)
  await expect(toasts(page)).toHaveCount(0)
  await expect(agent).toBeVisible()
  await expectFitsPhone(page, 'reconnecting')

  await restore()
  await runClockUntil(page, async () => expect(mark).toHaveCount(0, { timeout: 1000 }))
})
