import type { Locator, Page } from '@playwright/test'
import { agentPanel, expectTab, panelTab } from './calm-panel.js'
import { expect } from './fixtures.js'

const tablist = (page: Page) => agentPanel(page).getByRole('tablist', { name: 'Panel tabs' })

/** Every panel tab's box, left to right, as numbers that compare exactly. */
const tabBoxes = async (page: Page) =>
  tablist(page)
    .getByRole('tab')
    .evaluateAll((tabs) =>
      tabs.map((tab) => {
        const box = tab.getBoundingClientRect()
        return [box.x, box.y, box.width, box.height].map((value) => Math.round(value * 10) / 10)
      }),
    )

/** How the selected tab draws its mark: inside its own box, and never cut off by the row. */
async function expectMarkInside(tab: Locator, where: string): Promise<void> {
  const mark = await tab.evaluate((node) => {
    const row = node.closest('[role="tablist"]')
    const box = node.getBoundingClientRect()
    const shown = row?.getBoundingClientRect() ?? box
    const shadow = getComputedStyle(node).boxShadow
    return {
      inset: shadow.includes('inset'),
      inRow: box.left >= shown.left - 0.5 && box.right <= shown.right + 0.5,
      filled: getComputedStyle(node).backgroundColor !== 'rgba(0, 0, 0, 0)',
    }
  })
  expect(mark, where).toEqual({ inset: true, inRow: true, filled: true })
}

/** Switches through Files, Diff and Processes, checking the mark and that the row never moves. */
export async function expectCalmTabs(page: Page, press: (tab: Locator) => Promise<void>): Promise<void> {
  const before = await tabBoxes(page)
  for (const name of ['Files', 'Diff', 'Processes'] as const) {
    await press(panelTab(page, name))
    await expectTab(page, name)
    await expectMarkInside(panelTab(page, name), name)
    expect(await tabBoxes(page), `${name}: the row keeps its place`).toEqual(before)
  }
}
