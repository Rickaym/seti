import type { Locator, Page } from '@playwright/test'
import { pickMore } from './calm-header.js'
import { expect } from './fixtures.js'

/** The Calm right panel beside an agent's chat. */
export const agentPanel = (page: Page) => page.getByRole('region', { name: 'Agent panel', exact: true })

type TabName = 'Files' | 'Diff' | 'Terminal' | 'Processes'

/** One of the panel's tabs, which may count processes running, files changed and notes. */
export const panelTab = (page: Page, name: TabName) =>
  agentPanel(page)
    .getByRole('tablist', { name: 'Panel tabs' })
    .getByRole('tab', { name: new RegExp(`^${name}(, \\d+ (running|changed files?))?(, \\d+ notes?)?$`, 'u') })

/** The terminals of the agent's folder, as sub-tabs of the Terminal tab. */
export const terminalTabs = (page: Page) =>
  agentPanel(page).getByRole('tablist', { name: 'Terminals' }).getByRole('tab')

/** Opens Processes from the header's More menu and gives the panel it shows in. */
export async function openProcesses(page: Page): Promise<Locator> {
  await pickMore(page, /^Processes/)
  await expectTab(page, 'Processes')
  return agentPanel(page)
}

/** Expects the tab to be the one the panel shows. */
export async function expectTab(page: Page, name: TabName): Promise<void> {
  await expect(panelTab(page, name)).toHaveAttribute('aria-selected', 'true')
}

/** The panel's left edge sits at or right of the chat's right edge: beside it, not over it. */
export async function expectBeside(page: Page, chat: Locator): Promise<void> {
  const panel = await agentPanel(page).boundingBox()
  const column = await chat.boundingBox()
  if (panel === null || column === null) {
    throw new Error('the panel or the chat is not laid out')
  }
  expect(panel.x).toBeGreaterThanOrEqual(column.x + column.width - 1)
}
