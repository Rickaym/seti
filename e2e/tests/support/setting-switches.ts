import type { Locator, Page } from '@playwright/test'
import { expect } from './fixtures.js'

/** The app settings pages and the on/off settings each shows as a switch. */
const PAGES: [hash: string, switches: string[]][] = [
  ['#settings/general', ['Calm layout', 'Group calls']],
  ['#settings/notifications', ['Away', 'Push', 'Sound', 'Workspace only']],
  ['#settings/ea', ['Mute EA', 'Relays', 'Pass on']],
]

/** Opens each page and hands each of its on/off settings, found as a switch, to `check`. */
export async function eachSettingSwitch(page: Page, check: (control: Locator) => Promise<void>): Promise<void> {
  for (const [hash, names] of PAGES) {
    await page.goto(`/${hash}`)
    for (const name of names) {
      const control = page.getByRole('main').getByRole('switch', { name, exact: true })
      await expect(control).toBeVisible()
      await check(control)
    }
  }
}
