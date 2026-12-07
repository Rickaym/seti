import type { Locator, Page } from '@playwright/test'
import { expect } from './fixtures.js'

/** Each detail page that opens from a settings list, and the list its back arrow returns to. */
const DETAILS: [detail: string, back: string, list: string][] = [
  ['#settings/mods/draw', 'Back to mods', '#settings/mods'],
  ['#settings/mods/add', 'Back to mods', '#settings/mods'],
]

/** Opens each detail page and goes back with `press`, landing on the list that holds it. */
export async function eachSettingsBack(page: Page, press: (back: Locator) => Promise<void>): Promise<void> {
  for (const [detail, name, list] of DETAILS) {
    await page.goto(`/${detail}`)
    const back = page.getByRole('main').getByRole('button', { name, exact: true })
    await expect(back).toBeVisible()
    await press(back)
    await expect(page).toHaveURL(new RegExp(`${list}$`))
  }
  await page.goto('/#settings/credentials')
  await page
    .getByRole('main')
    .getByRole('button', { name: /^Default/ })
    .first()
    .click()
  const back = page.getByRole('main').getByRole('button', { name: 'Back to credentials', exact: true })
  await expect(back).toBeVisible()
  await press(back)
  await expect(page).toHaveURL(/#settings\/credentials$/)
}
