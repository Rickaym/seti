import type { Locator } from '@playwright/test'
import { expect, test } from './support/fixtures.js'

const radius = async (locator: Locator) => locator.evaluate((el) => getComputedStyle(el).borderTopLeftRadius)

test('a button that opens a popover keeps the rounding of every other button', async ({ page }) => {
  await page.goto('/#settings/channels')
  const main = page.getByRole('main')
  const opener = main.getByRole('button', { name: 'New', exact: true })
  await expect(opener).toHaveAttribute('data-slot', 'popover-trigger')
  const plain = main.getByRole('button', { name: 'Open as JSON' })
  expect(await radius(opener)).not.toBe('0px')
  expect(await radius(opener)).toBe(await radius(plain))
})

test('the Home and Requests headers share the page bar with its title type', async ({ page }) => {
  for (const [hash, name] of [
    ['home', 'Home'],
    ['requests', 'Requests'],
  ] as const) {
    await page.goto(`/#${hash}`)
    const bar = page.getByRole('main').locator('[data-slot="page-bar"]').first()
    const title = bar.getByRole('heading', { name, level: 1 })
    await expect(title).toHaveCSS('font-size', '18px')
    await expect(title).toHaveCSS('font-weight', '600')
    expect(await bar.evaluate((el) => el.getBoundingClientRect().height)).toBe(56)
  }
})
