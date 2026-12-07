import type { Locator, Page } from '@playwright/test'
import { openAgentSettings, type SettingsSection } from './agent-settings.js'
import { expect } from './fixtures.js'

/** The agent settings tabs and the on/off settings each shows as a switch. */
const TABS: [SettingsSection, string[]][] = [
  ['General', ['Notify']],
  ['Access', ['Sandbox']],
]

/** Opens the agent settings on each tab and hands each on/off setting, as a switch, to `check`. */
export async function eachAgentSwitch(page: Page, check: (control: Locator) => Promise<void>): Promise<void> {
  for (const [tab, names] of TABS) {
    const dialog = await openAgentSettings(page, tab)
    for (const name of names) {
      const control = dialog.getByRole('switch', { name, exact: true })
      await control.scrollIntoViewIfNeeded()
      await expect(control).toBeVisible()
      await check(control)
    }
    await expect(dialog.getByRole('switch', { name: 'Nightly', exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
  }
}
