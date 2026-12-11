import type { Locator, Page } from '@playwright/test'
import { chooseTheme } from './support/calm-themes.js'
import { expect, test } from './support/fixtures.js'
import { appHeader, healthButton, healthSheet, needsYouItem, statusItem } from './support/frame.js'
import { crowdSky, expectApart, expectClearOf, quietSky, visibleBoxes } from './support/sky-crowd.js'
import { stubOverlay, windowsStrip } from './support/titlebar.js'

test.use({ layout: 'calm' })

test.afterEach(async ({ request }) => {
  await quietSky(request)
  await chooseTheme(request, 'default')
})

/** Everything the sky bar draws that a pointer can land on or read. */
const barParts = (page: Page) =>
  appHeader(page).locator('[data-slot="app-logo"], [data-slot="sky-band"], button, [role="status"]')

const appRegion = async (locator: Locator) =>
  locator.evaluate((node) => getComputedStyle(node).getPropertyValue('app-region'))

async function crowdedAt(page: Page, width: number): Promise<void> {
  await page.setViewportSize({ width, height: 900 })
  await page.goto('/')
  await expect(needsYouItem(page)).toBeVisible()
  await expect(statusItem(page, 'Disk filling up')).toBeAttached()
  await expect(healthButton(page)).toBeVisible()
}

for (const width of [1280, 1440, 1920]) {
  test(`at ${String(width)} px in the installed app the sky bar fills the title bar beside the window controls`, async ({
    page,
    request,
  }) => {
    const strip = windowsStrip(width)
    await crowdSky(page, request)
    await page.addInitScript(stubOverlay, strip)
    await crowdedAt(page, width)
    await expect(page.locator('html')).toHaveAttribute('data-titlebar', 'overlay')

    const header = appHeader(page)
    expect((await header.boundingBox())?.height).toBe(strip.height)
    expect(await appRegion(header)).toBe('drag')
    for (const button of await header.getByRole('button').all()) {
      if (await button.isVisible()) {
        expect(await appRegion(button)).toBe('no-drag')
      }
    }
    await expect
      .poll(async () => {
        const parts = await visibleBoxes(barParts(page))
        expectApart(parts)
        expectClearOf(parts, { x: strip.x + strip.width, y: 0, width: width - strip.width, height: strip.height })
        return parts.length
      })
      .toBeGreaterThan(6)
  })
}

test('a crowded bar folds the least urgent items into Status and keeps needs you', async ({ page, request }) => {
  await crowdSky(page, request)
  await page.addInitScript(stubOverlay, windowsStrip(1280))
  await crowdedAt(page, 1280)
  const band = await appHeader(page).locator('[data-slot="sky-band"]').boundingBox()
  expect(band?.width ?? 0).toBeGreaterThanOrEqual(200)
  await expect(statusItem(page, '12 missed')).toBeHidden()
  await expect(statusItem(page, 'Away off')).toBeHidden()
  await expect(statusItem(page, 'Disk filling up')).toBeVisible()
  await expect(healthButton(page)).toHaveAccessibleName(/^Status: 4 to check, \d+ more$/)

  await healthButton(page).click()
  const sheet = healthSheet(page)
  await expect(sheet.getByRole('button', { name: '12 missed' })).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'Away off' })).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'Disk filling up' })).toBeVisible()
  await page.keyboard.press('Escape')

  await page.setViewportSize({ width: 1920, height: 900 })
  await page.evaluate(() => {
    const set = Reflect.get(window, 'setTitlebarStrip') as (value: object) => void
    set({ visible: false, x: 0, y: 0, width: 0, height: 0 })
  })
  await expect(statusItem(page, '12 missed')).toBeVisible()
  await expect(healthButton(page)).toHaveAccessibleName('Status: 4 to check')
})

test('in a browser tab the crowded bar keeps its height and never overlaps, in every bundled theme', async ({
  page,
  request,
}) => {
  await crowdSky(page, request)
  for (const theme of ['default', 'catppuccin.catppuccin', 'claude-theme.claude']) {
    await chooseTheme(request, theme)
    await crowdedAt(page, 1100)
    await expect(page.locator('html')).not.toHaveAttribute('data-titlebar')
    expect((await appHeader(page).boundingBox())?.height).toBe(40)
    expect(await appRegion(appHeader(page))).toBe('none')
    await expect
      .poll(async () => {
        const parts = await visibleBoxes(barParts(page))
        expectApart(parts)
        return parts.length
      })
      .toBeGreaterThan(6)
  }
})

test('the time and weather show a ring only for keyboard focus', async ({ page }) => {
  await page.goto('/')
  const readout = appHeader(page).locator('[data-slot="sky-readout"]')
  const today = page.getByRole('dialog', { name: 'Today' })
  const ringed = async () => readout.evaluate((node) => node.matches(':focus-visible'))

  await appHeader(page).locator('[data-slot="sky-band"]').click()
  await expect(today).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(today).toHaveCount(0)
  expect(await ringed()).toBe(false)

  await readout.click()
  await expect(today).toBeVisible()
  await page.mouse.click(700, 500)
  await expect(today).toHaveCount(0)
  await page.keyboard.press('Shift')
  expect(await ringed()).toBe(false)

  await readout.focus()
  await page.keyboard.press('Enter')
  await expect(today).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(readout).toBeFocused()
  expect(await ringed()).toBe(true)
})
