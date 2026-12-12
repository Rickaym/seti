import { expect, test, toasts } from './support/fixtures.js'
import { healthButton, healthSheet, statusBar } from './support/frame.js'
import { DROPPED_REQUEST, loseLink, runClockUntil, seedListedAgent } from './support/lost-link.js'
import { expectFitsPhone } from './support/phone-layout.js'

test.use({ allowedConsoleErrors: [DROPPED_REQUEST] })

test('a lost link on a phone turns Health into one Reconnecting item, with no toast and the list kept', async ({
  page,
}) => {
  const title = await seedListedAgent()
  await page.clock.install()
  await page.goto('/#agents')
  const agent = page.getByText(title).first()
  await expect(agent).toBeVisible()
  const health = healthButton(page, /^Health: /)
  await expect(health).toContainText('Health')

  const restore = await loseLink(page)
  for (let round = 0; round < 6; round += 1) {
    await page.clock.runFor(5000)
  }
  await expect(health).toContainText('Reconnecting')
  await expect(health).not.toHaveAttribute('data-tone', 'danger')
  await expect(statusBar(page).getByText('Reconnecting')).toHaveCount(1)
  await expect(toasts(page)).toHaveCount(0)
  await expect(agent).toBeVisible()
  await expectFitsPhone(page, 'reconnecting')

  await health.tap()
  const row = healthSheet(page).getByRole('status', { name: 'API reconnecting' })
  await expect(row).toContainText('The Seti server is not answering.')
  await expect(row).toHaveAttribute('data-tone', 'muted')
  await expectFitsPhone(page, 'health sheet while reconnecting')
  await page.keyboard.press('Escape')

  await restore()
  await runClockUntil(page, async () => expect(health).not.toContainText('Reconnecting', { timeout: 1000 }))
  await expect(health).toContainText('Health')
  await expect(toasts(page)).toHaveCount(0)
  await expect(agent).toBeVisible()
})

test.describe('in the Calm layout', () => {
  test.use({ layout: 'calm' })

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
    await expectFitsPhone(page, 'Calm reconnecting')

    await restore()
    await runClockUntil(page, async () => expect(mark).toHaveCount(0, { timeout: 1000 }))
  })
})
