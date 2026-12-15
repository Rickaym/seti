import type { Page } from '@playwright/test'
import { chooseTheme } from './support/calm-themes.js'
import { diskHealth, serveDiskHealth } from './support/disk.js'
import { expect, test } from './support/fixtures.js'
import {
  appHeader,
  failureMark,
  healthSheet,
  needsYouItem,
  statusBar,
  statusItem,
  railToolsButton,
  railToolsMenu,
  statusTool,
} from './support/frame.js'
import { crowdSky, quietSky } from './support/sky-crowd.js'
import { reportPreloadError } from './support/stale-build.js'
import { stubOverlay, windowsStrip } from './support/titlebar.js'
import { band } from './support/weather.js'

test.afterEach(async ({ request }) => {
  await quietSky(request)
  await chooseTheme(request, 'default')
})

/** The sky band's height: 3rem less the bottom rule. */
const BAND_PX = 47

const sidebar = (page: Page) => page.getByRole('complementary', { name: 'Sidebar' })

/** Every status item but needs you, as the Status list or the section names it. */
const LISTED: readonly (string | RegExp)[] = [
  /^Away/,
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

test('the sky band is 47 px tall in a tab and in the installed app', async ({ page }) => {
  await page.goto('/')
  expect(await bandHeight(page)).toBe(BAND_PX)
  await page.addInitScript(stubOverlay, windowsStrip(1280))
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-titlebar', 'overlay')
  expect(await bandHeight(page)).toBe(BAND_PX)
})

test('the work items and the plan sit under the tools, and health waits behind one counted button', async ({
  page,
  request,
}) => {
  await crowdSky(page, request)
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/')
  await expect(needsYouItem(page)).toBeVisible()
  const sky = appHeader(page).locator('[data-slot="sky-status"]')
  await expect(sky.getByRole('button')).toHaveCount(1)
  await expect(sidebar(page).locator('[data-slot="status-section"]')).toBeVisible()
  await expect(statusBar(page).getByText('Sample on')).toBeVisible()
  await expect(statusItem(page, 'Disk filling up')).toHaveCount(0)
  await expect(statusTool(page)).toHaveAccessibleName('4 things to check')

  await statusTool(page).click()
  const list = healthSheet(page)
  for (const name of LISTED) {
    const inSection = statusBar(page).getByRole('button', { name }).or(statusBar(page).getByRole('group', { name }))
    const inList = list.getByLabel(name)
    await expect(inSection.or(inList).first(), String(name)).toBeVisible()
  }
  await expect(sidebar(page).getByText(/missed/i)).toHaveCount(0)
  await expect(list.getByText(/missed/i)).toHaveCount(0)
  await page.keyboard.press('Escape')
})

test('collapsed to the rail the tools fold into one button beside the caution button, and every item waits in Status', async ({
  page,
  request,
}) => {
  await crowdSky(page, request)
  await page.goto('/')
  await expect(statusTool(page)).toBeVisible()
  await page.keyboard.press('Control+b')
  await expect(sidebar(page)).toHaveAttribute('data-shape', 'rail')
  await expect(statusBar(page)).toHaveCount(0)
  await expect(statusTool(page)).toHaveAccessibleName('4 things to check')
  await railToolsButton(page).click()
  const menu = railToolsMenu(page)
  await expect(menu.getByRole('button', { name: 'Plan usage: Logged out' })).toBeVisible()
  await expect(menu.getByText('Sample on')).toBeVisible()
  await expect(menu.locator('[data-slot="status-tool"]')).toHaveCount(0)
  await page.keyboard.press('Escape')

  await statusTool(page).click()
  const list = healthSheet(page)
  for (const name of ['Away off', /^Claude account/, 'Disk filling up', 'Sample on']) {
    await expect(list.getByRole('button', { name }).or(list.getByText(name)).first()).toBeVisible()
  }
  await expect(list.getByText(/missed/i)).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+b')
  await expect(statusBar(page).getByText('Sample on')).toBeVisible()
})

test('the open sidebar shows Away as a tool and the plan as its usage row, never as line items', async ({
  page,
  request,
}) => {
  await crowdSky(page, request)
  await page.setViewportSize({ width: 1920, height: 900 })
  await page.goto('/')
  await expect(
    sidebar(page).getByRole('navigation', { name: 'Tools' }).getByRole('button', { name: 'Away' }),
  ).toBeVisible()
  for (const key of ['away', 'account']) {
    await expect(statusBar(page).locator(`[data-fold-key="${key}"]`)).toHaveCount(0)
  }
  await expect(statusBar(page).locator('[data-slot="usage-row"]')).toHaveText('Logged out')
})

test('Update shows under the tools while a new build waits', async ({ page }) => {
  await page.goto('/#settings/general')
  await page.getByRole('textbox', { name: 'Your name' }).fill('Unsaved name')
  await reportPreloadError(page)
  await expect(statusBar(page).getByRole('button', { name: 'Update', exact: true })).toBeVisible()
  await expect(appHeader(page).getByRole('button', { name: 'Update', exact: true })).toHaveCount(0)
})

test('with no sidebar the strip marks only a failure, and the palette opens the Status sheet', async ({ page }) => {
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
  await serveDiskHealth(page, diskHealth('failure'))
  await page.setViewportSize({ width: 700, height: 800 })
  await page.goto('/')
  await expect(failureMark(page)).toHaveAttribute('data-tone', 'danger')
  await failureMark(page).click()
  await expect(healthSheet(page).getByRole('button', { name: 'Disk nearly full' })).toBeVisible()
})
