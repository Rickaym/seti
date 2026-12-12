import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures.js'
import { fromMore, menuButton, menuItem } from './support/frame.js'
import { expectTouchTarget, settled } from './support/phone-layout.js'

/** Phones have no Ctrl+K: the shortcut guide under More offers the palette too. */
async function openFromGuide(page: Page) {
  await menuButton(page).click()
  await menuItem(page, 'Shortcuts').click()
  const guide = page.getByRole('dialog', { name: 'Shortcuts' })
  await expect(guide).toBeVisible()
  await expect(guide.getByRole('region', { name: 'Agent status' })).toBeVisible()
  await expect(guide.getByRole('region', { name: 'Anywhere' })).toHaveCount(0)
  await expect(guide).not.toContainText(/\b(Alt|Opt|Ctrl|Cmd)\+/)
  await guide.getByRole('button', { name: 'Open command palette' }).click()
  await expect(guide).toBeHidden()
}

test('opens the palette as a card that fills the phone from Search atop More', async ({ page }) => {
  await page.goto('/#agents')
  const viewport = page.viewportSize() ?? { width: 0, height: 0 }
  const search = await fromMore(page, 'Search')
  await expectTouchTarget(search, 'Search', 'both')
  await search.tap()
  const palette = page.getByRole('dialog', { name: 'Search Seti' })
  await expect(palette).toBeVisible()
  await settled(page)
  const box = (await palette.boundingBox()) ?? { x: -1, y: -1, width: 0, height: 0 }
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.y).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(viewport.width)
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height)
  expect(box.width, 'the card takes the width less its margins').toBeGreaterThanOrEqual(viewport.width - 32)
  expect(box.height, 'the card takes most of the height').toBeGreaterThanOrEqual(viewport.height * 0.8)
  const scroll = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(scroll).toBe(0)

  await palette.getByRole('combobox').fill('context')
  await palette
    .getByRole('group', { name: 'Sections' })
    .getByRole('option', { name: /^Context/ })
    .click()
  await expect(page).toHaveURL(/#context$/)
  await expect(palette).toBeHidden()

  await openFromGuide(page)
  await palette.getByRole('button', { name: 'Close' }).click()
  await expect(palette).toBeHidden()
})
