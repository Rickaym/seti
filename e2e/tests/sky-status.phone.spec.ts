import type { Page } from '@playwright/test'
import { seedCalmAgents } from './support/calm-agents.js'
import { diskHealth, serveDiskHealth } from './support/disk.js'
import { expect, test } from './support/fixtures.js'
import {
  agentsTabCount,
  appHeader,
  failureMark,
  healthSheet,
  menu,
  needsYouItem,
  openStatus,
  reachStatusTool,
  statusBar,
} from './support/frame.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { colourOf, quietHealth, toolsWithoutGaps } from './support/status-health.js'

const tiles = (page: Page) => menu(page).getByRole('navigation', { name: 'Tools' })

test('on a phone with nothing to check More holds the plan in its block and no Status tile', async ({ page }) => {
  await seedCalmAgents()
  await quietHealth(page)
  await page.goto('/')
  await expect(agentsTabCount(page)).toContainText(/\d/)
  await expect(needsYouItem(page)).toBeHidden()
  await expect(failureMark(page)).toHaveCount(0)
  await expect(appHeader(page).getByRole('button', { name: /^Claude account|missed$|^Away/ })).toHaveCount(0)

  const tool = await reachStatusTool(page)
  const block = menu(page).locator('[data-slot="status-section"]')
  await expect(block).toHaveAttribute('data-shape', 'block')
  await expect(statusBar(page).getByRole('button', { name: /^Claude account/ })).toBeVisible()
  await expect(statusBar(page).getByRole('button', { name: /^Status|^MCP|^Resources|to check/ })).toHaveCount(0)
  await expect(statusBar(page).getByRole('group', { name: 'EA', exact: true })).toHaveCount(0)
  await expect(tiles(page).getByRole('button', { name: 'Settings' })).toBeVisible()
  await expect(tool).toHaveCount(0)
  expect(await toolsWithoutGaps(tiles(page))).toBe(true)
  await expectFitsPhone(page, 'More with nothing to check')

  await openStatus(page)
  await expect(healthSheet(page).getByRole('button', { name: /^MCP servers/ })).toContainText('12/15')
})

test('on a phone a warning is a To check tile in the warning colour, which opens the Status sheet', async ({
  page,
}) => {
  await quietHealth(page)
  await serveDiskHealth(page, diskHealth('warning'))
  await page.goto('/')
  await expect(failureMark(page)).toHaveCount(0)
  const tool = await reachStatusTool(page)
  await expect(tool).toHaveAccessibleName('1 thing to check')
  await expect(tool).toContainText('To check')
  await expect(tool).toHaveAttribute('data-tone', 'warning')
  const colours = await colourOf(tool, 'text-warning-text')
  expect(colours.element).toBe(colours.token)
  await expectTouchTarget(tool, 'the To check tile', 'both')
  await expect(statusBar(page).getByRole('button', { name: 'Disk filling up' })).toHaveCount(0)
  await expectFitsPhone(page, 'More with a thing to check')

  await tool.tap()
  const sheet = healthSheet(page)
  await expect(sheet.getByLabel(/^Claude account/)).toBeVisible()
  const storage = page.waitForResponse('**/api/storage')
  await sheet.getByRole('button', { name: 'Disk filling up' }).tap()
  await expect(page).toHaveURL(/#settings\/storage$/)
  await expect(sheet).toHaveCount(0)
  await storage
})

test('on a phone a real failure marks the strip and colours the tile, both opening Status', async ({ page }) => {
  await seedCalmAgents()
  await quietHealth(page)
  await serveDiskHealth(page, diskHealth('failure'))
  await page.goto('/')
  await expect(failureMark(page)).toHaveAttribute('data-tone', 'danger')
  await expectTouchTarget(failureMark(page), 'the failure mark', 'both')
  await failureMark(page).tap()
  const sheet = healthSheet(page)
  await expect(sheet.getByLabel(/^Claude account/)).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'EA', exact: true })).toHaveCount(0)
  await expect(sheet.getByRole('button', { name: 'Disk nearly full' })).toBeVisible()
  await expectFitsPhone(page, 'Status on a phone')
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)

  const tool = await reachStatusTool(page)
  await expect(tool).toHaveAttribute('data-tone', 'danger')
  const colours = await colourOf(tool, 'text-destructive')
  expect(colours.element).toBe(colours.token)
  await tool.tap()
  await expect(sheet.getByRole('button', { name: 'Disk nearly full' })).toBeVisible()
})
