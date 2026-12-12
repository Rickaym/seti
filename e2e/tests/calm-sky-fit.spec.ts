import type { Locator, Page } from '@playwright/test'
import { openReadyEa } from './support/calm-ea.js'
import { chooseTheme } from './support/calm-themes.js'
import { expect, test } from './support/fixtures.js'
import { appHeader, eaItem, healthButton, healthSheet, needsYouItem, statusItem } from './support/frame.js'
import { crowdSky, expectApart, expectClearOf, quietSky, visibleBoxes } from './support/sky-crowd.js'
import { stubOverlay, windowsStrip } from './support/titlebar.js'

test.use({ permissions: ['microphone'] })

test.afterEach(async ({ request }) => {
  await quietSky(request)
  await chooseTheme(request, 'default')
})

/** Everything the bar lays over its sky that a pointer can land on or read. */
const barParts = (page: Page) =>
  appHeader(page).locator(
    '[data-slot="app-logo"], [data-slot="sky-readout"], [data-slot="sky-status"] :is(button, [role="status"])',
  )

const skyBand = (page: Page) => appHeader(page).locator('[data-slot="sky-band"]')

/** The groups laid over the sky and the stretch the day's path takes between them. */
async function overlayBoxes(page: Page) {
  const groups = await visibleBoxes(appHeader(page).locator('[data-slot="sky-start"], [data-slot="sky-end"]'))
  const day = await visibleBoxes(skyBand(page).locator('polyline').first())
  return { groups, day }
}

const appRegion = async (locator: Locator) =>
  locator.evaluate((node) => getComputedStyle(node).getPropertyValue('app-region'))

/** The status items crowd the app, and an EA call runs on the sidebar's EA row. */
async function crowdedCall(page: Page, width: number): Promise<void> {
  await page.setViewportSize({ width, height: 900 })
  await openReadyEa(page)
  await page.getByRole('main').getByRole('button', { name: 'Call', exact: true }).click()
  await expect(page.getByRole('main').getByRole('region', { name: 'Live call' })).toBeVisible()
  await page.goto('/#home')
  await expect(needsYouItem(page)).toBeVisible()
  await expect(eaItem(page).getByTestId('ea-bar-status')).toHaveText('Listening')
}

const SHORT_SET = /^(Sidebar|sky-readout|.*need you)$/

/** Only the wordmark, the sidebar button, the sky and needs you show; a live call stays off it. */
async function expectShortSet(page: Page): Promise<void> {
  const header = appHeader(page)
  await expect(header.locator('[data-slot="sky-status"] [data-fold-key]')).toHaveCount(0)
  await expect(header.getByRole('group', { name: 'EA', exact: true })).toHaveCount(0)
  await expect(header.getByRole('button', { name: /^Status:|^Claude account|missed$|^Away|^Disk/ })).toHaveCount(0)
  const names = await header
    .getByRole('button')
    .evaluateAll((nodes) =>
      nodes
        .filter((node) => node.getClientRects().length > 0)
        .map((node) => node.getAttribute('aria-label') ?? (node as HTMLElement).dataset.slot ?? ''),
    )
  expect(names.filter((name) => !SHORT_SET.test(name))).toEqual([])
}

for (const width of [1280, 1440, 1920]) {
  test(`at ${String(width)} px in the installed app the sky holds its short set and nothing overlaps`, async ({
    page,
    request,
  }) => {
    const strip = windowsStrip(width)
    await crowdSky(page, request)
    await page.addInitScript(stubOverlay, strip)
    await crowdedCall(page, width)
    await expect(page.locator('html')).toHaveAttribute('data-titlebar', 'overlay')

    const header = appHeader(page)
    expect((await header.boundingBox())?.height).toBe(48)
    expect(await appRegion(header)).toBe('drag')
    for (const button of await header.getByRole('button').all()) {
      if (await button.isVisible()) {
        expect(await appRegion(button)).toBe('no-drag')
      }
    }
    await expectShortSet(page)
    await expect
      .poll(async () => {
        const parts = await visibleBoxes(barParts(page))
        expectApart(parts)
        expectClearOf(parts, { x: strip.x + strip.width, y: 0, width: width - strip.width, height: strip.height })
        return parts.length
      })
      .toBeGreaterThanOrEqual(3)
    expect(await skyBand(page).boundingBox()).toMatchObject({ x: 0, width })
    expect(await appRegion(skyBand(page))).toBe('drag')
  })
}

test('in a browser tab the crowded app keeps the bar short and 48 px tall, in every bundled theme', async ({
  page,
  request,
}) => {
  await crowdSky(page, request)
  for (const theme of ['default', 'catppuccin.catppuccin', 'claude-theme.claude']) {
    await chooseTheme(request, theme)
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto('/')
    await expect(needsYouItem(page)).toBeVisible()
    await expect(page.locator('html')).not.toHaveAttribute('data-titlebar')
    expect((await appHeader(page).boundingBox())?.height).toBe(48)
    expect(await appRegion(appHeader(page))).toBe('none')
    await expectShortSet(page)
    await expect
      .poll(async () => {
        const parts = await visibleBoxes(barParts(page))
        expectApart(parts)
        return parts.length
      })
      .toBeGreaterThanOrEqual(3)
  }
})

test('the section folds what has no room into Status, the least urgent first', async ({ page, request }) => {
  await crowdSky(page, request)
  await page.addInitScript(stubOverlay, windowsStrip(1280))
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/')
  await expect(statusItem(page, 'Disk filling up')).toBeVisible()
  await expect(statusItem(page, /^Claude account/)).toBeHidden()
  await expect(statusItem(page, 'Away off')).toBeHidden()
  await expect(healthButton(page)).toHaveAccessibleName(/^Status: 4 to check, \d+ more$/)
  await expect(healthButton(page)).toHaveAttribute('data-more', /^[1-9]/)

  await healthButton(page).click()
  const sheet = healthSheet(page)
  await expect(sheet.getByLabel(/^Claude account/)).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'Away off' })).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'Disk filling up' })).toBeVisible()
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

for (const width of [1280, 1440, 1920]) {
  test(`at ${String(width)} px the sky runs the window's width, under groups clear of each other and the day`, async ({
    page,
    request,
  }) => {
    await crowdSky(page, request)
    await crowdedCall(page, width)
    for (const shape of ['open', 'rail'] as const) {
      if (shape === 'rail') {
        await page.keyboard.press('Control+b')
        await expect(page.getByRole('complementary', { name: 'Sidebar' })).toHaveAttribute('data-shape', 'rail')
      }
      expect(await skyBand(page).boundingBox(), shape).toMatchObject({ x: 0, y: 0, width, height: 47 })
      await expect
        .poll(async () => {
          const { groups, day } = await overlayBoxes(page)
          expectApart([...groups, ...day.map((path) => ({ name: 'the day', box: { ...path.box, y: 0, height: 47 } }))])
          return groups.length + day.length
        })
        .toBe(3)
    }
  })
}

test('a click on the sky anywhere outside the groups opens Today', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  const today = page.getByRole('dialog', { name: 'Today' })
  const { groups } = await overlayBoxes(page)
  const ends = groups.map(({ box }) => box)
  const left = Math.max(...ends.filter((box) => box.x < 720).map((box) => box.x + box.width))
  const right = Math.min(...ends.filter((box) => box.x > 720).map((box) => box.x))
  for (const x of [left + 4, 720, right - 4]) {
    await page.mouse.click(x, 40)
    await expect(today, String(x)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(today).toHaveCount(0)
  }
})
