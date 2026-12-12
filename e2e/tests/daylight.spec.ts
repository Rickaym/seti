import type { Locator } from '@playwright/test'
import { expect, test } from './support/fixtures.js'
import { appHeader, statusBar } from './support/frame.js'

async function rect(locator: Locator) {
  const box = await locator.boundingBox()
  expect(box).not.toBeNull()
  return box ?? { x: 0, y: 0, width: 0, height: 0 }
}

test('the sky band runs under the whole bar, behind the logo, and names the day in its label', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-06-21T14:30:00+02:00'))
  await page.goto('/')
  const header = appHeader(page)
  const band = header
    .locator('[data-slot="sky-band"]')
    .getByRole('img', { name: /^Daylight, 02:30 PM\. Sunrise 04:4\d AM, sunset 09:3\d PM$/ })
  await expect(band).toBeVisible()

  const logo = await rect(header.getByText('SETI', { exact: true }))
  const box = await rect(band)
  const headerBox = await rect(header)
  expect(box.x, 'the band starts behind the logo').toBeLessThanOrEqual(logo.x)
  expect(Math.abs(box.x - headerBox.x)).toBeLessThanOrEqual(1)
  expect(Math.abs(box.x + box.width - headerBox.x - headerBox.width)).toBeLessThanOrEqual(1)
  expect(headerBox.height).toBe(48)
  await expect(statusBar(page).getByRole('img', { name: /^Daylight/ })).toHaveCount(0)

  await band.hover()
  await expect(page.getByRole('tooltip')).toHaveCount(0)
})
