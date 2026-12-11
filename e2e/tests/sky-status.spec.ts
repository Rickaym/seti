import { seedCalmAgents } from './support/calm-agents.js'
import { diskHealth, serveDiskHealth } from './support/disk.js'
import { expect, test } from './support/fixtures.js'
import { healthButton, healthGroup, healthSheet, needsYouItem, statusBar, statusItem } from './support/frame.js'

test.use({ layout: 'calm' })

test('the sky bar ends with the work items, the plan and one health dot', async ({ page }) => {
  await seedCalmAgents()
  await page.goto('/')
  const status = statusBar(page)
  await expect(status.getByRole('group', { name: 'Work' })).toBeVisible()
  await expect(needsYouItem(page)).toHaveCount(1)
  await expect(needsYouItem(page).locator('[data-glyph="blocked"]')).toBeVisible()
  await expect(status.getByRole('button', { name: /^Claude account/ })).toBeVisible()
  await expect(healthButton(page)).toHaveAccessibleName(/^Status: (healthy|\d+ to check)$/)
  const flagged = await healthGroup(page)
    .locator('[data-tone="warning"], [data-tone="danger"], [data-tone="critical"]')
    .count()
  await expect(healthGroup(page).getByRole('button')).toHaveCount(flagged === 0 ? 1 : flagged)
  await expect(healthGroup(page).getByRole('status')).toHaveCount(0)
})

test('a warning shows as its own item, and the dot opens Status with a row per item', async ({ page }) => {
  await serveDiskHealth(page, diskHealth('warning'))
  await page.goto('/#agents')
  const disk = statusItem(page, 'Disk filling up')
  await expect(disk).toHaveAttribute('data-tone', 'warning')
  await expect(healthButton(page)).toHaveAccessibleName(/^Status: \d+ to check$/)
  await expect(healthButton(page)).not.toHaveAttribute('data-tone', 'muted')

  await healthButton(page).click()
  const sheet = healthSheet(page)
  for (const name of [/^Resources/, /^Disk filling up$/, /^MCP servers/, /^API /, /^Sandbox/, /^Permission mode/]) {
    await expect(sheet.getByLabel(name).first()).toBeVisible()
  }
  await sheet.getByRole('button', { name: 'Disk filling up' }).click()
  await expect(page).toHaveURL(/#settings\/storage$/)
  await expect(sheet).toHaveCount(0)
})

test('the band gives way to the items down to 200 px', async ({ page }) => {
  await seedCalmAgents()
  await serveDiskHealth(page, diskHealth('failure'))
  await page.setViewportSize({ width: 1100, height: 800 })
  await page.goto('/')
  await expect(statusItem(page, 'Disk nearly full')).toBeVisible()
  await expect(needsYouItem(page)).toBeVisible()
  const box = await page.getByRole('banner').locator('[data-slot="sky-band"]').boundingBox()
  expect(box?.width ?? 0).toBeGreaterThanOrEqual(200)
})
