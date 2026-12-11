import type { Page } from '@playwright/test'
import { openReadyEa } from './support/calm-ea.js'
import { chooseTheme } from './support/calm-themes.js'
import { diskHealth, serveDiskHealth } from './support/disk.js'
import { expect, test } from './support/fixtures.js'
import {
  appHeader,
  eaItem,
  eaRow,
  failureMark,
  healthButton,
  healthSheet,
  needsYouItem,
  startLayout,
  statusBar,
  statusItem,
} from './support/frame.js'
import { crowdSky, quietSky } from './support/sky-crowd.js'
import { reportPreloadError } from './support/stale-build.js'
import { stubOverlay, windowsStrip } from './support/titlebar.js'
import { band } from './support/weather.js'

test.use({ permissions: ['microphone'] })

test.afterEach(async ({ request }) => {
  await quietSky(request)
  await chooseTheme(request, 'default')
})

/** The classic header's band height, which the Calm sky keeps: 3rem less the bottom rule. */
const CLASSIC_BAND = 47

const sidebar = (page: Page) => page.getByRole('complementary', { name: 'Sidebar' })

/** Every status item but needs you, as the Status list or the section names it. */
const LISTED: readonly (string | RegExp)[] = [
  /^Away/,
  /missed$/,
  /^Vim mode/,
  /^Claude account/,
  /^Resources/,
  /^Disk/,
  /^Push/,
  /^MCP servers/,
  /^API /,
  /^Sandbox/,
  /^Permission mode/,
]

async function bandHeight(page: Page): Promise<number> {
  await expect(band(page)).toBeVisible()
  return (await band(page).boundingBox())?.height ?? 0
}

test('with Calm off the classic band and status bar stay as they were', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('contentinfo')).toBeVisible()
  await expect(page.locator('[data-slot="status-section"]')).toHaveCount(0)
  expect(await bandHeight(page)).toBe(CLASSIC_BAND)
  await page.addInitScript(stubOverlay, windowsStrip(1280))
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/')
  expect(await bandHeight(page)).toBe(CLASSIC_BAND)
})

test('the Calm sky band is the classic band height in a tab and in the installed app', async ({ page }) => {
  await startLayout(page.context(), 'calm')
  await page.goto('/')
  expect(await bandHeight(page)).toBe(CLASSIC_BAND)
  await page.addInitScript(stubOverlay, windowsStrip(1280))
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-titlebar', 'overlay')
  expect(await bandHeight(page)).toBe(CLASSIC_BAND)
})

test('every status item but needs you sits under the tools, and folds into Status by priority', async ({
  page,
  request,
}) => {
  await startLayout(page.context(), 'calm')
  await crowdSky(page, request)
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/')
  await expect(needsYouItem(page)).toBeVisible()
  const sky = appHeader(page).locator('[data-slot="sky-status"]')
  await expect(sky.getByRole('button')).toHaveCount(1)
  await expect(sidebar(page).locator('[data-slot="status-section"]')).toBeVisible()
  await expect(statusItem(page, '12 missed')).toBeVisible()
  await expect(statusItem(page, 'Disk filling up')).toBeVisible()
  await expect(healthButton(page)).toHaveAccessibleName(/^Status: 4 to check, \d+ more$/)

  await healthButton(page).click()
  const list = healthSheet(page)
  await expect(statusBar(page).getByText('Sample on').or(list.getByText('Sample on')).first()).toBeVisible()
  for (const name of LISTED) {
    const inSection = statusBar(page).getByRole('button', { name }).or(statusBar(page).getByRole('group', { name }))
    const inList = list.getByLabel(name)
    await expect(inSection.or(inList).first(), String(name)).toBeVisible()
  }
  await page.keyboard.press('Escape')
})

test('collapsed to the rail the section is one health mark, and every item waits in Status', async ({
  page,
  request,
}) => {
  await startLayout(page.context(), 'calm')
  await crowdSky(page, request)
  await page.goto('/')
  await expect(statusItem(page, '12 missed')).toBeVisible()
  await page.keyboard.press('Control+b')
  await expect(sidebar(page)).toHaveAttribute('data-shape', 'rail')
  const section = statusBar(page)
  await expect(section).toHaveAttribute('data-shape', 'rail')
  await expect(section.getByRole('button').filter({ visible: true })).toHaveCount(1)
  await expect(healthButton(page)).toHaveAccessibleName(/^Status: 4 to check/)
  const mark = await healthButton(page).boundingBox()
  expect(Math.min(mark?.width ?? 0, mark?.height ?? 0)).toBeGreaterThanOrEqual(44)

  await healthButton(page).click()
  const list = healthSheet(page)
  for (const name of ['12 missed', 'Away off', /^Claude account/, 'Disk filling up']) {
    await expect(list.getByRole('button', { name }).first()).toBeVisible()
  }
  await list.getByRole('button', { name: '12 missed' }).click()
  await expect(page).toHaveURL(/#requests/)
  await page.keyboard.press('Control+b')
  await expect(statusItem(page, '12 missed')).toBeVisible()
})

test('the EA shows its state on its sidebar row, not in the Status section, and calls from there', async ({ page }) => {
  await startLayout(page.context(), 'calm')
  await openReadyEa(page)
  await page.goto('/#home')
  await expect(statusBar(page).getByRole('group', { name: 'EA', exact: true })).toHaveCount(0)
  await expect(appHeader(page).locator('[data-slot="sky-call"]')).toBeHidden()
  const row = eaRow(page)
  await row.getByRole('button', { name: 'Start an EA call' }).click()
  await expect(eaItem(page).getByTestId('ea-bar-status')).toHaveText('Listening')
  await expect(row.locator('[data-slot="ea-state"]')).toContainText('Listening')
  await expect(row.locator('[data-glyph="running"]')).toBeVisible()
  await page.keyboard.press('Control+b')
  const mark = sidebar(page).locator('[data-slot="ea-state"]')
  await expect(mark.locator('[data-glyph="running"]')).toBeVisible()
  const icon = await mark.locator('xpath=preceding-sibling::*[local-name()="svg"]').boundingBox()
  const corner = await mark.boundingBox()
  expect((corner?.x ?? 0) + 1).toBeGreaterThanOrEqual((icon?.x ?? 0) + (icon?.width ?? 0))
  await page.keyboard.press('Control+b')
  await row.getByRole('button', { name: 'Hang up the EA call' }).click()
  await expect(eaItem(page).getByTestId('ea-bar')).toHaveCount(0)
  await expect(row.locator('[data-slot="ea-state"]')).toHaveCount(0)
  await row.getByRole('button', { name: /^EA/ }).first().click()
  await expect(page).toHaveURL(/#ea$/)
})

test('Away sits on the stats line with the health mark and the plan', async ({ page, request }) => {
  await startLayout(page.context(), 'calm')
  await crowdSky(page, request)
  await page.setViewportSize({ width: 1920, height: 900 })
  await page.goto('/')
  const stats = statusBar(page).getByRole('group', { name: 'Health' }).locator('..')
  await expect(stats.locator('[data-fold-key="away"]')).toBeAttached()
  await expect(statusBar(page).getByRole('group', { name: 'Work' }).locator('[data-fold-key="away"]')).toHaveCount(0)
})

test('Update shows under the tools while a new build waits', async ({ page }) => {
  await startLayout(page.context(), 'calm')
  await page.goto('/#settings/general')
  await page.getByRole('textbox', { name: 'Your name' }).fill('Unsaved name')
  await reportPreloadError(page)
  await expect(statusBar(page).getByRole('button', { name: 'Update', exact: true })).toBeVisible()
  await expect(appHeader(page).getByRole('button', { name: 'Update', exact: true })).toHaveCount(0)
})

test('with no sidebar the strip marks only a failure, and the palette opens the Status sheet', async ({ page }) => {
  await startLayout(page.context(), 'calm')
  await serveDiskHealth(page, diskHealth('warning'))
  await page.setViewportSize({ width: 700, height: 800 })
  await page.goto('/')
  await expect(needsYouItem(page).or(appHeader(page).locator('[data-slot="sky-band"]')).first()).toBeVisible()
  await expect(sidebar(page)).toHaveCount(0)
  await expect(failureMark(page)).toHaveCount(0)
  await page.keyboard.press('Control+k')
  const palette = page.getByRole('dialog', { name: 'Search Seti' })
  await palette.getByRole('combobox').fill('>status')
  await palette
    .getByRole('option', { name: /^Status/ })
    .first()
    .click()
  const sheet = healthSheet(page)
  await expect(sheet.getByRole('button', { name: 'Disk filling up' })).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'Away off' })).toBeVisible()
})

test('with no sidebar a real failure marks the strip, which opens Status', async ({ page }) => {
  await startLayout(page.context(), 'calm')
  await serveDiskHealth(page, diskHealth('failure'))
  await page.setViewportSize({ width: 700, height: 800 })
  await page.goto('/')
  await expect(failureMark(page)).toHaveAttribute('data-tone', 'danger')
  await failureMark(page).click()
  await expect(healthSheet(page).getByRole('button', { name: 'Disk nearly full' })).toBeVisible()
})
