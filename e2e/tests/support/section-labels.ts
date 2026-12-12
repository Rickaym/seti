import type { Locator, Page } from '@playwright/test'
import { expect } from './fixtures.js'
import { calmFrame } from './frame.js'

/** How a section label looks: size, weight, letter spacing, case and colour. */
async function labelStyle(label: Locator): Promise<string> {
  return label.evaluate((el) => {
    const style = getComputedStyle(el)
    return [style.fontSize, style.fontWeight, style.letterSpacing, style.textTransform, style.color].join(' | ')
  })
}

/** The Credentials summary's labels and a mod's facts look alike. */
export async function expectOneLabelStyle(page: Page): Promise<void> {
  const main = page.getByRole('main')
  await page.goto('/#settings/credentials')
  const used = main.locator('dt', { hasText: /^Used by$/ }).first()
  await expect(used).toBeVisible()
  const first = await labelStyle(used)
  expect(first).toContain(calmFrame(page) ? 'normal | none' : 'uppercase')
  await page.goto('/#settings/mods/draw')
  const version = main.locator('dl[aria-label="About this mod"] dt', { hasText: /^Version$/ })
  await expect(version).toBeVisible()
  expect(await labelStyle(version)).toEqual(first)
}
