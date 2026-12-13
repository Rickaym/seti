import type { Locator, Page } from '@playwright/test'
import { seedIdleAgent } from './support/agent-chrome.js'
import { expect, test } from './support/fixtures.js'
import { appHeader, sidebar, sidebarButton } from './support/frame.js'

const toggle = (page: Page) => sidebar(page).getByRole('button', { name: 'Sidebar', exact: true })
const switcher = (page: Page) => sidebar(page).getByRole('button', { name: /^Workspace: / })
const head = (page: Page) => sidebar(page).locator('[data-slot="sidebar-head"]')

async function box(locator: Locator) {
  const found = await locator.boundingBox()
  expect(found).not.toBeNull()
  return found ?? { x: 0, y: 0, width: 0, height: 0 }
}

const background = async (locator: Locator) => locator.evaluate((node) => getComputedStyle(node).backgroundColor)

/** The boxes a toggle must leave as it found them. */
const layout = async (page: Page) => ({
  sidebar: await box(sidebar(page)),
  main: await box(page.getByRole('main')),
  header: await box(appHeader(page)),
  toggle: await box(toggle(page)),
  switcher: await box(switcher(page)),
})

test('the sidebar toggle ends the first row, right of the workspace switcher, and is not in the sky bar', async ({
  page,
}) => {
  await seedIdleAgent('Agent beside the toggle')
  await page.goto('/#home')
  await expect(sidebar(page)).toHaveAttribute('data-shape', 'open')
  await expect(appHeader(page).getByRole('button', { name: 'Sidebar' })).toHaveCount(0)
  await expect(toggle(page)).toHaveAttribute('aria-expanded', 'true')
  await expect(toggle(page)).toHaveAttribute('aria-keyshortcuts', 'Control+B')
  await expect(toggle(page)).toHaveAccessibleDescription('Collapse sidebar (Ctrl+B)')
  await expect(switcher(page).locator('[data-slot="sidebar-toggle"]')).toHaveCount(0)

  const names = await head(page)
    .getByRole('button')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label')))
  expect(names).toEqual([expect.stringMatching(/^Workspace: /), 'Sidebar'])

  const row = await box(switcher(page))
  const button = await box(toggle(page))
  const side = await box(sidebar(page))
  expect(button.y).toBe(row.y)
  expect(button.height).toBe(row.height)
  expect(button.x).toBeGreaterThanOrEqual(row.x + row.width)
  expect(side.x + side.width - (button.x + button.width)).toBeLessThanOrEqual(10)
  expect((await box(toggle(page).locator('svg'))).width).toBe((await box(switcher(page).locator('svg').first())).width)

  await switcher(page).hover()
  const rowHover = await background(switcher(page))
  expect(rowHover).not.toBe('rgba(0, 0, 0, 0)')
  await toggle(page).hover()
  await expect.poll(async () => background(toggle(page))).toBe(rowHover)
})

test('mouse and keyboard toggle the sidebar from the same height, and twice returns the same boxes', async ({
  page,
}) => {
  await seedIdleAgent('Agent beside the rail toggle')
  await page.goto('/#home')
  await page.evaluate(async () => {
    await document.fonts.ready
  })
  await expect(sidebar(page)).toHaveAttribute('data-shape', 'open')
  const before = await layout(page)

  await toggle(page).click()
  await expect(sidebar(page)).toHaveAttribute('data-shape', 'rail')
  await expect(toggle(page)).toHaveAttribute('aria-expanded', 'false')
  await expect(toggle(page)).toHaveAccessibleDescription('Expand sidebar (Ctrl+B)')
  await expect(sidebar(page).getByRole('button').first()).toHaveAttribute('data-slot', 'sidebar-toggle')
  const rail = await box(sidebar(page))
  const railToggle = await box(toggle(page))
  expect(railToggle.y).toBe(before.toggle.y)
  expect(railToggle.height).toBe(before.toggle.height)
  expect(Math.abs(railToggle.x + railToggle.width / 2 - (rail.x + rail.width / 2))).toBeLessThan(1)

  await toggle(page).click()
  await expect(sidebar(page)).toHaveAttribute('data-shape', 'open')
  expect(await layout(page)).toEqual(before)

  await switcher(page).focus()
  await page.keyboard.press('Tab')
  await expect(toggle(page)).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(sidebar(page)).toHaveAttribute('data-shape', 'rail')
  await expect(toggle(page)).toBeFocused()
  await page.keyboard.press('Space')
  await expect(sidebar(page)).toHaveAttribute('data-shape', 'open')
  await expect(toggle(page)).toBeFocused()
  expect(await layout(page)).toEqual(before)
})

test('under a takeover the toggle ends the Back row in the same place', async ({ page }) => {
  await page.goto('/#home')
  const onHome = await box(toggle(page))
  await sidebarButton(page, 'Settings').click()
  await expect(sidebar(page).getByRole('heading', { name: 'Settings' })).toBeVisible()
  const names = await head(page)
    .getByRole('button')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label')))
  expect(names.at(0)).toBe('Back')
  expect(names.at(-1)).toBe('Sidebar')
  expect(await box(toggle(page))).toEqual(onHome)

  await toggle(page).click()
  await expect(sidebar(page)).toHaveAttribute('data-shape', 'rail')
  expect((await box(toggle(page))).y).toBe(onHome.y)
  await toggle(page).click()
  await expect(sidebar(page).getByRole('heading', { name: 'Settings' })).toBeVisible()
})
