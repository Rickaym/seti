import { seedCalmAgents } from './support/calm-agents.js'
import { diskHealth, serveDiskHealth } from './support/disk.js'
import { expect, test } from './support/fixtures.js'
import {
  appHeader,
  healthButton,
  healthGroup,
  healthSheet,
  needsYouItem,
  statusBar,
  statusItem,
} from './support/frame.js'

test.use({ layout: 'calm' })

test('the sky keeps the needs-you count; the work items, the plan and the health mark sit under the tools', async ({
  page,
}) => {
  await seedCalmAgents()
  await page.goto('/')
  await expect(needsYouItem(page)).toHaveCount(1)
  await expect(needsYouItem(page).locator('[data-glyph="blocked"]')).toBeVisible()
  const sky = appHeader(page).locator('[data-slot="sky-status"]')
  await expect(sky.getByRole('button', { name: /^Claude account/ })).toHaveCount(0)
  await expect(sky.getByRole('button', { name: /^Status:/ })).toHaveCount(0)

  const section = statusBar(page)
  await expect(
    page.getByRole('complementary', { name: 'Sidebar' }).locator('[data-slot="status-section"]'),
  ).toBeVisible()
  await expect(section.getByRole('group', { name: 'Work' })).toBeAttached()
  await expect(section.getByRole('button', { name: /^Claude account/, includeHidden: true })).toBeAttached()
  await expect(healthButton(page)).toHaveAccessibleName(/^Status: (healthy|\d+ to check)(, \d+ more)?$/)
  const flagged = await healthGroup(page)
    .locator(
      '[data-fold-key] [data-tone="warning"], [data-fold-key] [data-tone="danger"], [data-fold-key] [data-tone="critical"]',
    )
    .count()
  await expect(healthGroup(page).getByRole('button')).toHaveCount(flagged + 1)
})

test('a warning shows as its own item in the muted colour, and the mark opens Status with a row per item', async ({
  page,
}) => {
  await serveDiskHealth(page, diskHealth('warning'))
  await page.goto('/#agents')
  const disk = statusItem(page, 'Disk filling up')
  await expect(disk).toHaveAttribute('data-tone', 'warning')
  const colours = await disk.evaluate((node) => {
    const probe = document.createElement('span')
    probe.className = 'text-muted-foreground'
    document.body.append(probe)
    const muted = getComputedStyle(probe).color
    probe.remove()
    return { item: getComputedStyle(node).color, muted }
  })
  expect(colours.item).toBe(colours.muted)
  await expect(healthButton(page)).toHaveAccessibleName(/^Status: \d+ to check/)
  await expect(healthButton(page).locator('[data-glyph="interrupted"]')).toBeVisible()

  await healthButton(page).click()
  const sheet = healthSheet(page)
  for (const name of [/^Resources/, /^Disk filling up$/, /^MCP servers/, /^API /, /^Sandbox/, /^Permission mode/]) {
    await expect(sheet.getByLabel(name).first()).toBeVisible()
  }
  const storage = page.waitForResponse('**/api/storage')
  await sheet.getByRole('button', { name: 'Disk filling up' }).click()
  await expect(page).toHaveURL(/#settings\/storage$/)
  await expect(sheet).toHaveCount(0)
  await storage
})

test('a real failure takes the failure colour and the failure glyph', async ({ page }) => {
  await serveDiskHealth(page, diskHealth('failure'))
  await page.goto('/')
  await expect(statusItem(page, 'Disk nearly full')).toHaveAttribute('data-tone', 'danger')
  await expect(healthButton(page)).toHaveAttribute('data-tone', 'danger')
  await expect(healthButton(page).locator('[data-glyph="error"]')).toBeVisible()
  await expect(appHeader(page).getByRole('button', { name: /^Status:/ })).toHaveCount(0)
})

test('the palette opens the Status list', async ({ page }) => {
  await page.goto('/')
  await expect(healthButton(page)).toBeVisible()
  await page.keyboard.press('Control+k')
  const palette = page.getByRole('dialog', { name: 'Search Seti' })
  await palette.getByRole('combobox').fill('>status')
  await palette
    .getByRole('option', { name: /^Status/ })
    .first()
    .click()
  await expect(healthSheet(page)).toBeVisible()
  await expect(
    healthSheet(page)
      .getByLabel(/^Sandbox/)
      .first(),
  ).toBeVisible()
})
