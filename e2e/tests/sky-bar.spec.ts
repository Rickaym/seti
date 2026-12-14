import type { Locator, Page } from '@playwright/test'
import { expect, test } from './support/fixtures.js'
import { appHeader } from './support/frame.js'
import { setModEnabled } from './support/mods.js'
import { mockWeather, NOW, overcastAt, resetWeatherMod, weatherOn } from './support/weather.js'

const CONDITIONS = [
  ['clear', 'Clear, 17 C'],
  ['partly_cloudy', 'Partly cloudy, 16 C'],
  ['cloudy', 'Overcast, 12 C'],
  ['fog', 'Fog, 7 C'],
  ['drizzle', 'Drizzle, 11 C'],
  ['rain', 'Rain, 12 C'],
  ['heavy_rain', 'Heavy rain, 13 C'],
  ['thunderstorm', 'Thunderstorm, 21 C'],
  ['snow', 'Snow, -2 C'],
  ['sleet', 'Sleet, 1 C'],
] as const

const skyBand = (page: Page) =>
  appHeader(page)
    .locator('[data-slot="sky-band"]')
    .getByRole('img', { name: /^Daylight/ })
const stars = (page: Page) => skyBand(page).locator('g[fill="var(--daylight-star)"] circle')
const sunBelow = (page: Page) => skyBand(page).locator('circle[fill="none"][stroke="var(--daylight-path-past)"]')

/** The words beside the band name no sunrise or sunset, and no location left unset. */
async function expectQuietReadout(page: Page, state: string): Promise<void> {
  const readout = appHeader(page).locator('[data-slot="sky-readout"]')
  await expect(readout, state).not.toContainText(/Sunset|Sunrise|Time zone/)
  await expect(readout.locator('svg.lucide-map-pin-off'), state).toHaveCount(0)
}

test.afterEach(async ({ request }) => {
  await resetWeatherMod(request)
})

test('the sky bar draws the day with the Weather mod off, at the time zone city', async ({ page, request }) => {
  await setModEnabled(request, 'weather', false)
  const asked = await mockWeather(page)
  await page.clock.setFixedTime(NOW)
  await page.goto('/')
  await expect(skyBand(page)).toHaveAccessibleName(/^Daylight, 2:30 PM\. Sunrise 4:4\d AM, sunset 9:3\d PM$/)
  await expect(skyBand(page)).toHaveAttribute('data-weather', 'absent')
  await expect(skyBand(page).locator('canvas')).toHaveCount(0)
  const box = await skyBand(page).boundingBox()
  expect(box?.width ?? 0).toBeGreaterThan(400)
  expect(box?.height).toBe(47)
  expect(asked).toEqual([])
})

test('a new install draws the sun and moon and looks nothing up until Weather is on', async ({ page }) => {
  const asked = await mockWeather(page)
  await page.clock.setFixedTime(NOW)
  await page.goto('/')
  await expect(skyBand(page)).toHaveAttribute('data-weather', 'off')
  await expect(skyBand(page)).toHaveAccessibleName(/sunset \d{1,2}:\d\d PM$/)
  await expectQuietReadout(page, 'weather off')
  expect(asked).toEqual([])
})

test('with Weather on the band draws each condition and names it', async ({ page, request }) => {
  test.slow()
  await weatherOn(request)
  const asked = await mockWeather(page)
  await page.clock.setFixedTime(NOW)
  await page.goto('/')
  await expect(skyBand(page)).toHaveAccessibleName(/\. Light rain, 14 C$/)
  await expect(skyBand(page).locator('canvas')).toHaveCount(3)
  expect(asked).toEqual(['?lat=52.5&lon=13.4'])
  for (const [condition, words] of CONDITIONS) {
    await page.goto(`/?weather=${condition}`)
    await expect(skyBand(page), condition).toHaveAccessibleName(new RegExp(`\\. ${words}$`))
    await expect(skyBand(page).locator('canvas')).toHaveCount(3)
    await expectQuietReadout(page, condition)
  }
})

test('the sun stands below the horizon at night, dawn and dusk, and lit at midday', async ({ page }) => {
  const times = [
    ['2026-12-21T23:30:00+01:00', '11:30 PM', 1],
    ['2026-12-21T07:50:00+01:00', '7:50 AM', 1],
    ['2026-12-21T16:30:00+01:00', '4:30 PM', 1],
    ['2026-12-21T12:00:00+01:00', '12:00 PM', 0],
  ] as const
  for (const [at, time, below] of times) {
    await page.clock.setFixedTime(new Date(at))
    await page.goto('/')
    await expect(skyBand(page)).toHaveAccessibleName(new RegExp(`^Daylight, ${time}\\.`))
    await expect(sunBelow(page), time).toHaveCount(below)
  }
  await expect(stars(page).first()).toBeAttached()
})

test('while the forecast loads or is missing the band keeps the day and says nothing more', async ({
  page,
  request,
}) => {
  await weatherOn(request)
  await page.route(/\/api\/mods\/weather\/forecast\?/, () => undefined)
  await page.clock.setFixedTime(NOW)
  await page.goto('/')
  await expect(skyBand(page)).toHaveAttribute('data-weather', 'loading')
  await expect(skyBand(page)).toHaveAccessibleName(/sunset \d{1,2}:\d\d PM$/)

  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await page.route(/\/api\/mods\/weather\/forecast\?/, async (route) => {
    await route.fulfill({ json: { data: null, meta: {} } })
  })
  await page.reload()
  await expect(skyBand(page)).toHaveAttribute('data-weather', 'none')
  await expect(skyBand(page)).toHaveAccessibleName(/sunset \d{1,2}:\d\d PM$/)
  await expect(skyBand(page).locator('canvas')).toHaveCount(0)
})

/** A glass pill's background alpha and backdrop filter as the page computes them. */
const glassOf = async (pill: Locator) =>
  pill.evaluate((node) => {
    const style = getComputedStyle(node)
    const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
    if (context === null) {
      return { alpha: 1, filter: style.backdropFilter }
    }
    context.fillStyle = style.backgroundColor
    context.fillRect(0, 0, 1, 1)
    return { alpha: (context.getImageData(0, 0, 1, 1).data[3] ?? 255) / 255, filter: style.backdropFilter }
  })

test('the readout over the sky is glass in light and dark, and the wordmark has no pill and still opens', async ({
  page,
}) => {
  await page.clock.setFixedTime(NOW)
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await page.goto('/')
    const pills = appHeader(page).locator('[data-slot="sky-glass"]')
    await expect(pills, 'only the time and counts sit on glass').toHaveCount(1)
    for (const pill of await pills.all()) {
      const glass = await glassOf(pill)
      expect(glass.alpha, `${scheme}: the pill lets the sky through`).toBeLessThan(0.65)
      expect(glass.alpha, `${scheme}: the pill keeps a tint`).toBeGreaterThan(0.1)
      expect(glass.filter, `${scheme}: the pill blurs the sky behind`).toContain('blur')
    }
    const logo = appHeader(page).getByRole('img', { name: 'SETI' })
    await logo.hover()
    await expect(logo).toHaveAttribute('data-open', 'true')
    const panel = (await glassOf(logo.locator('.wordmark-backdrop'))).alpha
    expect(panel, `${scheme}: the wordmark sits on the sky, with no pill`).toBe(0)
    await page.mouse.move(700, 600)
    await expect(logo).toHaveAttribute('data-open', 'false')
  }
})

/** The page x of the middle of what a canvas draws, weighted by its opacity. */
const drawnCentre = async (canvas: Locator) =>
  canvas.evaluate((node: HTMLCanvasElement) => {
    const { data, width } = node.getContext('2d')?.getImageData(0, 0, node.width, node.height) ?? {
      data: [],
      width: 1,
    }
    let weight = 0
    let sum = 0
    for (let index = 3; index < data.length; index += 4) {
      const alpha = data[index] ?? 0
      weight += alpha
      sum += alpha * (((index - 3) / 4) % width)
    }
    const box = node.getBoundingClientRect()
    return weight === 0 ? Number.NaN : box.left + ((sum / weight + 0.5) * box.width) / width
  })

test("at 1440 px an hour's cloud sits over that hour on the day's path", async ({ page, request }) => {
  await weatherOn(request)
  await page.setViewportSize({ width: 1440, height: 900 })
  await mockWeather(page, overcastAt([6, 7, 8, 9, 10]))
  await page.clock.setFixedTime(NOW)
  await page.goto('/')
  await expect(skyBand(page)).toHaveAccessibleName(/Clear, 14 C$/)
  const eight = await skyBand(page).locator('g[stroke="var(--daylight-line)"] line').nth(8).boundingBox()
  const tick = (eight?.x ?? 0) + (eight?.width ?? 0) / 2
  const clouds = skyBand(page).locator('canvas').nth(1)
  await expect.poll(async () => Math.abs((await drawnCentre(clouds)) - tick)).toBeLessThan(6)
})
