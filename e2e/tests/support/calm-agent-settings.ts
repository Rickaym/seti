import type { APIRequestContext, Locator, Page, TestInfo } from '@playwright/test'
import { openAgentSettings, showSection, type SettingsSection } from './agent-settings.js'
import { tokenColour } from './calm-layout.js'
import { BUNDLED_THEMES, chooseTheme } from './calm-themes.js'
import { expect } from './fixtures.js'

const TABS: readonly SettingsSection[] = ['General', 'Access', 'Team', 'Session']

/** The settings' tab row: Calm draws it segmented, classic as underlined tabs. */
export const sectionTabs = (dialog: Locator): Locator => dialog.getByRole('tablist', { name: 'Sections' })

/** The lifecycle footer sits on the sidebar surface in Calm. */
export async function expectSidebarFooter(page: Page, dialog: Locator): Promise<void> {
  const footer = dialog.getByRole('group', { name: 'Lifecycle' }).locator('xpath=../..')
  const fill = await footer.evaluate((el) => getComputedStyle(el).backgroundColor)
  expect(fill).toBe(await tokenColour(page, '--sidebar'))
}

/** Shoots every tab of the open settings, and the access edit view, in each bundled theme. */
export async function shootSettings(
  page: Page,
  request: APIRequestContext,
  info: TestInfo,
  open: { id: string; device: string },
): Promise<number> {
  let shots = 0
  for (const theme of BUNDLED_THEMES) {
    await chooseTheme(request, theme)
    for (const scheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme: scheme })
      await page.goto(`/?look=${theme}-${scheme}#agents/${open.id}`)
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
      const dialog = await openAgentSettings(page, 'General')
      for (const tab of TABS) {
        await showSection(dialog, tab)
        await page.screenshot({ path: info.outputPath(`${open.device}-${theme}-${scheme}-${tab}.png`) })
        shots += 1
      }
      await showSection(dialog, 'Access')
      await dialog.getByRole('button', { name: 'Edit access' }).click()
      const access = page.getByRole('dialog', { name: /^Access of / })
      await expect(access.getByRole('region', { name: 'Workers' })).toBeVisible()
      await page.screenshot({ path: info.outputPath(`${open.device}-${theme}-${scheme}-access-edit.png`) })
      shots += 1
      await page.keyboard.press('Escape')
      await expect(access).toHaveCount(0)
    }
  }
  return shots
}
