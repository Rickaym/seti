import type { Locator, Page } from '@playwright/test'
import { expect } from './fixtures.js'

/** The tabs of the agent settings, the most used first. */
export type SettingsSection = 'General' | 'Access' | 'Team' | 'Session'

/** Each tab's rows for an idle agent with no model, PRs or channels. */
const SECTIONS: readonly (readonly [SettingsSection, readonly string[]])[] = [
  ['General', ['Role', 'Desk', 'Workspace', 'Color', 'Notify', 'List folder', 'Folders']],
  ['Access', ['Credentials', 'Services', 'Isolation', 'Bypass', 'Rules']],
  ['Team', ['Group chat', 'Channels', 'Threads']],
  ['Session', ['Cost', 'Dreaming', 'Memory', 'CPU', 'Worker budget', 'Compaction']],
]

/** The open agent settings: the desktop popover or the phone sheet, found by their section tabs. */
export const settingsDialog = (page: Page): Locator =>
  page.getByRole('dialog').filter({ has: page.getByRole('tablist', { name: 'Sections' }) })

/** Switches the open agent settings to one tab. */
export async function showSection(dialog: Locator, section: SettingsSection): Promise<Locator> {
  const tab = dialog.getByRole('tab', { name: section, exact: true })
  await tab.click()
  await expect(tab).toHaveAttribute('aria-selected', 'true')
  return dialog.getByRole('tabpanel', { name: section })
}

/** Opens the agent settings from the cog in `scope` (the page's main area by default) on one tab. */
export async function openAgentSettings(
  page: Page,
  section: SettingsSection = 'General',
  scope: Locator = page.getByRole('main'),
): Promise<Locator> {
  const dialog = settingsDialog(page)
  await expect(dialog, 'the agent settings closed before they open again').toHaveCount(0)
  await scope.getByRole('button', { name: 'Agent settings' }).first().click()
  await expect(dialog).toBeVisible()
  await showSection(dialog, section)
  return dialog
}

/** Opens the folded colour choices in the General tab. */
export async function expandColors(dialog: Locator): Promise<void> {
  const chip = dialog.getByRole('button', { name: /^Colour / })
  if ((await chip.getAttribute('aria-expanded')) !== 'true') {
    await chip.click()
  }
  await expect(chip).toHaveAttribute('aria-expanded', 'true')
}

/** Checks the agent settings in `dialog`: four tabs in order, each with its rows, then actions. */
export async function expectGroupedSettings(dialog: Locator): Promise<void> {
  const tabs = dialog.getByRole('tablist', { name: 'Sections' }).getByRole('tab')
  await expect(tabs).toHaveText(SECTIONS.map(([name]) => name))
  for (const [name, rows] of SECTIONS) {
    const panel = await showSection(dialog, name)
    await expect(panel.locator('dt')).toHaveText([...rows])
    const body = await panel.boundingBox()
    for (const action of ['Restart session', 'Archive']) {
      const button = dialog.getByRole('button', { name: action, exact: true })
      await expect(button, `${action} on ${name}`).toBeInViewport()
      const box = await button.boundingBox()
      expect(box?.y ?? 0, `${action} below ${name}`).toBeGreaterThanOrEqual((body?.y ?? 0) + (body?.height ?? 0) - 1)
    }
  }
  await expectLifecycleFooter(dialog)
}

/** Restart and Archive side by side, each with its consequence. */
async function expectLifecycleFooter(dialog: Locator): Promise<void> {
  const footer = dialog.getByRole('group', { name: 'Lifecycle' })
  await expect(footer.getByRole('button')).toHaveText(['Restart session', 'Archive'])
  const restart = footer.getByRole('button', { name: 'Restart session', exact: true })
  const archive = footer.getByRole('button', { name: 'Archive', exact: true })
  await expect(restart).toHaveAccessibleDescription(/^Keeps the conversation/)
  await expect(archive).toHaveAccessibleDescription(/^(Leaves the list|Stop the agent)/)
  const [restartBox, archiveBox] = [await restart.boundingBox(), await archive.boundingBox()]
  expect(archiveBox?.y).toBe(restartBox?.y)
  expect(archiveBox?.x ?? 0).toBeGreaterThan((restartBox?.x ?? 0) + (restartBox?.width ?? 0))
}

/** Checks a row of the open tab puts its value under its label, at the label's left edge. */
export async function expectStacked(panel: Locator, label: string): Promise<void> {
  const term = panel.locator('dt').filter({ hasText: new RegExp(`^${label}$`) })
  const value = term.locator('xpath=following-sibling::dd[1]')
  const [t, v] = [await term.boundingBox(), await value.boundingBox()]
  expect(t !== null && v !== null, `${label} is on screen`).toBe(true)
  if (t !== null && v !== null) {
    expect(v.y, `${label}'s value sits under its label`).toBeGreaterThanOrEqual(t.y + t.height - 1)
    expect(Math.abs(v.x - t.x), `${label}'s value starts at the label's edge`).toBeLessThan(2)
  }
}
