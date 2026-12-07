import type { Locator, Page } from '@playwright/test'
import { expect } from './fixtures.js'

/** Each settings page with filter selects, the selects it shows and the choice each starts on. */
const PAGES: [hash: string, selects: [name: string, shown: string][]][] = [
  [
    '#settings/audit',
    [
      ['Area', 'All areas'],
      ['Actor', 'All actors'],
    ],
  ],
  ['#settings/json', [['Group', 'All groups']]],
]

/** Opens each page and hands its filter selects, showing their first choice, to `check`. */
export async function eachFilterSelect(page: Page, check: (select: Locator) => Promise<void>): Promise<void> {
  for (const [hash, selects] of PAGES) {
    await page.goto(`/${hash}`)
    for (const [name, shown] of selects) {
      const select = page.getByRole('main').getByRole('combobox', { name })
      await expect(select).toHaveText(shown)
      await check(select)
    }
  }
}
