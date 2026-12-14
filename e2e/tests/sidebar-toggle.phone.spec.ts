import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures.js'
import { appHeader } from './support/frame.js'

const tab = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Tabs' }).getByRole('button', { name, exact: true })

/** The phone header's visible controls by name: the band that opens Today and needs you. */
const headerControls = async (page: Page) =>
  appHeader(page)
    .getByRole('button')
    .evaluateAll((nodes) =>
      nodes.filter((node) => node.getClientRects().length > 0).map((node) => node.getAttribute('aria-label') ?? ''),
    )

test('a phone has no sidebar toggle, and its header keeps the band strip alone', async ({ page }) => {
  await page.goto('/#home')
  const viewport = page.viewportSize()
  for (const name of ['Home', 'Agents', 'Requests']) {
    await tab(page, name).tap()
    await expect(tab(page, name)).toHaveAttribute('aria-current', 'page')
    await expect(page.getByRole('button', { name: 'Sidebar', exact: true })).toHaveCount(0)
    await expect(page.getByRole('complementary', { name: 'Sidebar' })).toHaveCount(0)
    await expect(appHeader(page).locator('[data-slot="app-logo"]')).toHaveCount(0)
    const header = await appHeader(page).boundingBox()
    expect(header).toMatchObject({ x: 0, y: 0, height: 48, width: viewport?.width })
    const controls = await headerControls(page)
    expect(controls.at(0)).toMatch(/^Today: /)
    expect(controls.filter((control) => !/^Today: |need you$/.test(control))).toEqual([])
  }
})
