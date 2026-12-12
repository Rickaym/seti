import type { Locator, Page } from '@playwright/test'
import { expect, test } from './support/fixtures.js'
import { appHeader, menu, menuButton } from './support/frame.js'
import { stubOverlay, type Strip } from './support/titlebar.js'

const WINDOWS: Strip = { visible: true, x: 0, y: 0, width: 1302, height: 33 }
const MAC: Strip = { visible: true, x: 78, y: 0, width: 1362, height: 28 }
const HIDDEN: Strip = { visible: false, x: 0, y: 0, width: 0, height: 0 }

async function setStrip(page: Page, strip: Strip): Promise<void> {
  await page.evaluate((next) => {
    const set = Reflect.get(window, 'setTitlebarStrip') as (value: Strip) => void
    set(next)
  }, strip)
}

async function rect(locator: Locator) {
  const box = await locator.boundingBox()
  expect(box).not.toBeNull()
  return box ?? { x: 0, y: 0, width: 0, height: 0 }
}

const appRegion = async (locator: Locator) =>
  locator.evaluate((node) => getComputedStyle(node).getPropertyValue('app-region'))

test('the header keeps its height from the top edge, under the title bar, clear of the window buttons', async ({
  page,
}) => {
  await page.addInitScript(stubOverlay, WINDOWS)
  await page.goto('/')
  const header = appHeader(page)
  const band = header.getByRole('img', { name: /^Daylight/ })
  await expect(page.locator('html')).toHaveAttribute('data-titlebar', 'overlay')

  const headerBox = await rect(header)
  expect(headerBox.y).toBe(0)
  expect(headerBox.height).toBe(48)
  const bandBox = await rect(band)
  expect(bandBox.y).toBe(0)
  expect(bandBox.height).toBeGreaterThan(WINDOWS.height)
  expect((await rect(header.getByText('SETI', { exact: true }))).x).toBeGreaterThanOrEqual(16)
  expect(bandBox).toMatchObject({ x: 0, width: page.viewportSize()?.width })
  const end = await rect(header.locator('[data-slot="sky-end"]'))
  expect(end.x + end.width).toBeLessThanOrEqual(WINDOWS.width - 8)

  expect(await appRegion(header)).toBe('drag')
})

test('the header follows the strip as it changes and returns when the OS title bar does', async ({ page }) => {
  await page.addInitScript(stubOverlay, WINDOWS)
  await page.goto('/')
  const header = appHeader(page)
  const logo = header.getByText('SETI', { exact: true })
  await expect(page.locator('html')).toHaveAttribute('data-titlebar', 'overlay')

  await setStrip(page, MAC)
  await expect.poll(async () => (await rect(header)).height).toBe(48)
  const besideStrip = (await rect(logo)).x
  expect(besideStrip).toBeGreaterThanOrEqual(MAC.x + 16)

  await setStrip(page, HIDDEN)
  await expect(page.locator('html')).not.toHaveAttribute('data-titlebar')
  await expect.poll(async () => (await rect(header)).height).toBe(48)
  expect((await rect(logo)).x, 'the header moves back by the strip').toBe(besideStrip - MAC.x)
  expect(await appRegion(header)).toBe('none')
})

test('a browser tab keeps the usual header', async ({ page }) => {
  await page.goto('/')
  const header = appHeader(page)
  await expect(header.getByRole('img', { name: /^Daylight/ })).toBeVisible()
  await expect(page.locator('html')).not.toHaveAttribute('data-titlebar')
  expect((await rect(header)).height).toBe(48)
  expect(await appRegion(header)).toBe('none')
})

test('in a narrow window More and its page sit clear of the title bar and take clicks', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 800 })
  await page.addInitScript(stubOverlay, { ...WINDOWS, width: 562 })
  await page.goto('/')
  const strip = await rect(appHeader(page))
  expect(await appRegion(appHeader(page))).toBe('drag')
  const button = menuButton(page)
  expect((await rect(button)).y, 'More sits under the strip').toBeGreaterThanOrEqual(strip.y + strip.height)
  expect(await appRegion(button)).not.toBe('drag')
  await button.click()
  const drawer = menu(page)
  await expect(drawer).toBeVisible()
  expect((await rect(drawer)).y, 'the More page starts under the strip').toBeGreaterThanOrEqual(strip.y + strip.height)
  expect(await appRegion(drawer)).not.toBe('drag')
})
