import type { Page } from '@playwright/test'
import type { SystemInfo } from '@seti/shared'
import { seedCalmAgents } from './support/calm-agents.js'
import { diskHealth } from './support/disk.js'
import { expect, test } from './support/fixtures.js'
import { appHeader, healthSheet, needsYouItem, openStatus, sidebar, statusBar, statusTool } from './support/frame.js'
import { colourOf, quietHealth, serveMcp, toolsWithoutGaps } from './support/status-health.js'

const tools = (page: Page) => sidebar(page).getByRole('navigation', { name: 'Tools' })

/** Serves the system read with the disk health `level` names at the time of each poll. */
async function serveDisk(page: Page, level: () => 'ok' | 'warning' | 'failure'): Promise<void> {
  await page.route('**/api/system', async (route) => {
    const real = (await (await route.fetch()).json()) as { data: SystemInfo }
    const now = level()
    const disk = now === 'ok' ? real.data.disk : diskHealth(now)
    await route.fulfill({ json: { ...real, data: { ...real.data, disk } } })
  })
}

test('with nothing to check the foot is the tools and the usage row: no health line, no Status button', async ({
  page,
}) => {
  await seedCalmAgents()
  await quietHealth(page)
  await page.goto('/')
  await expect(needsYouItem(page)).toHaveCount(1)
  const sky = appHeader(page).locator('[data-slot="sky-status"]')
  await expect(sky.getByRole('button', { name: /^Claude account|^Status/ })).toHaveCount(0)

  const section = statusBar(page)
  await expect(section.getByRole('group', { name: 'Work' })).toBeAttached()
  await expect(section.locator('[data-slot="usage-row"]').getByRole('button', { name: /^Plan usage/ })).toBeVisible()
  await expect(section.getByRole('group', { name: 'Health' })).toHaveCount(0)
  await expect(section.getByRole('button', { name: /^Status|^MCP|to check/ })).toHaveCount(0)
  await expect(tools(page).getByRole('button', { name: 'Settings' })).toBeVisible()
  await expect(statusTool(page)).toHaveCount(0)
  expect(await toolsWithoutGaps(tools(page))).toBe(true)

  await openStatus(page)
  await expect(healthSheet(page).getByRole('button', { name: /^MCP servers/ })).toContainText('12/15')
})

test('a warning is one caution button in the tools, counted, which opens Status at its row', async ({ page }) => {
  await quietHealth(page)
  await serveDisk(page, () => 'warning')
  await page.goto('/#agents')
  const tool = statusTool(page)
  await expect(tool).toHaveAccessibleName('1 thing to check')
  await expect(tool).toHaveAttribute('data-tone', 'warning')
  await expect(tool).toHaveText('1')
  const colours = await colourOf(tool, 'text-warning-text')
  expect(colours.element).toBe(colours.token)
  expect(colours.element).not.toBe((await colourOf(tool, 'text-attention')).token)
  await expect(statusBar(page).getByRole('button', { name: 'Disk filling up' })).toHaveCount(0)

  await tool.hover()
  await expect(page.getByRole('tooltip')).toHaveText('1 thing to check')
  await tool.focus()
  await page.keyboard.press('Enter')
  const list = healthSheet(page)
  await expect(list.getByRole('button', { name: 'Disk filling up' })).toBeVisible()
  await expect(list.getByRole('button', { name: /^MCP servers/ })).toBeVisible()
  const storage = page.waitForResponse('**/api/storage')
  await list.getByRole('button', { name: 'Disk filling up' }).click()
  await expect(page).toHaveURL(/#settings\/storage$/)
  await expect(list).toHaveCount(0)
  await storage
})

test('a real failure colours the caution button in the failure colour', async ({ page }) => {
  await quietHealth(page)
  await serveDisk(page, () => 'failure')
  await page.goto('/')
  await expect(statusTool(page)).toHaveAttribute('data-tone', 'danger')
  const colours = await colourOf(statusTool(page), 'text-destructive')
  expect(colours.element).toBe(colours.token)
  await expect(appHeader(page).getByRole('button', { name: /^Status:/ })).toHaveCount(0)
})

test('MCP servers all fine leave no button; one failing counts as a thing to check', async ({ page }) => {
  await quietHealth(page)
  await page.goto('/')
  await expect(tools(page).getByRole('button', { name: 'Settings' })).toBeVisible()
  await expect(statusTool(page)).toHaveCount(0)

  await page.unroute('**/api/capabilities/summary')
  await serveMcp(page, { connected: 12, failed: 3 })
  await page.reload()
  await expect(statusTool(page)).toHaveAccessibleName('1 thing to check')
  await statusTool(page).click()
  await expect(healthSheet(page).getByRole('button', { name: /^MCP servers/ })).toContainText('12/15')
})

test('the count follows health live: the button comes with a warning and goes once it clears', async ({ page }) => {
  let level: 'ok' | 'warning' = 'ok'
  await quietHealth(page)
  await serveDisk(page, () => level)
  await page.goto('/')
  await expect(tools(page).getByRole('button', { name: 'Settings' })).toBeVisible()
  await expect(statusTool(page)).toHaveCount(0)
  level = 'warning'
  await expect(statusTool(page)).toHaveAccessibleName('1 thing to check', { timeout: 15_000 })
  level = 'ok'
  await expect(statusTool(page)).toHaveCount(0, { timeout: 15_000 })
})

test('collapsed to the rail the caution button sits in the tools column only while something warns', async ({
  page,
}) => {
  await quietHealth(page)
  await page.goto('/')
  await page.keyboard.press('Control+b')
  await expect(sidebar(page)).toHaveAttribute('data-shape', 'rail')
  await expect(statusBar(page).getByRole('button').filter({ visible: true })).toHaveCount(1)
  await expect(statusTool(page)).toHaveCount(0)
  expect(await toolsWithoutGaps(tools(page))).toBe(true)

  await serveDisk(page, () => 'warning')
  await page.reload()
  await expect(sidebar(page)).toHaveAttribute('data-shape', 'rail')
  await expect(statusTool(page)).toHaveAccessibleName('1 thing to check')
  await statusTool(page).click()
  const list = healthSheet(page)
  await expect(list.getByRole('button', { name: 'Disk filling up' })).toBeVisible()
  await expect(list.getByRole('button', { name: 'Away off' })).toBeVisible()
  const toolBox = await statusTool(page).boundingBox()
  const listBox = await list.boundingBox()
  expect(listBox?.x ?? 0).toBeGreaterThan((toolBox?.x ?? 0) + (toolBox?.width ?? 0) - 1)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+b')
})
