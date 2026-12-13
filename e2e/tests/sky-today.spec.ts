import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures.js'
import { appHeader } from './support/frame.js'
import { pickOption } from './support/select.js'
import { mockWeather, NOW, resetWeatherMod, weatherOn } from './support/weather.js'

const readout = (page: Page) => appHeader(page).locator('[data-slot="sky-readout"]')
const today = (page: Page) => page.getByRole('dialog', { name: 'Today' })

test.afterEach(async ({ request }) => {
  await resetWeatherMod(request)
})

/** The readout never names a sunrise or sunset, nor that no location is set. */
async function expectQuietReadout(page: Page): Promise<void> {
  await expect(readout(page)).not.toContainText(/Sunset|Sunrise|Time zone/)
  await expect(readout(page).locator('svg.lucide-map-pin-off')).toHaveCount(0)
}

test('beside the band the sky bar names the time, and the weather once there is one', async ({ page, request }) => {
  await mockWeather(page)
  await page.clock.setFixedTime(NOW)
  await page.goto('/')
  await expect(readout(page)).toHaveText('2:30 PM')
  await expectQuietReadout(page)

  await weatherOn(request)
  await page.reload()
  await expect(readout(page)).toHaveText('2:30 PMLight rain, 14 C')
  await expect(readout(page).locator('svg.lucide-cloud-rain')).toHaveCount(1)
  await expectQuietReadout(page)

  await page.clock.setFixedTime(new Date('2026-06-21T23:10:00+02:00'))
  await page.reload()
  await expect(readout(page)).toHaveText('11:10 PMLight rain, 14 C')
  await expectQuietReadout(page)
})

test('while the forecast loads or is missing the bar shows only the time', async ({ page, request }) => {
  await weatherOn(request)
  await page.route(/\/api\/mods\/weather\/forecast\?/, () => undefined)
  await page.clock.setFixedTime(NOW)
  await page.goto('/')
  await expect(readout(page)).toHaveText('2:30 PM')
  await expectQuietReadout(page)
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await page.route(/\/api\/mods\/weather\/forecast\?/, async (route) => {
    await route.fulfill({ json: { data: null, meta: {} } })
  })
  await page.reload()
  await expect(readout(page)).toHaveText('2:30 PM')
  await expect(readout(page).locator('svg')).toHaveCount(0)
  await expectQuietReadout(page)
})

test('Today opens from the words or the band with the day, the hours, the moon and the settings', async ({
  page,
  request,
}) => {
  await weatherOn(request)
  await mockWeather(page)
  await page.clock.setFixedTime(NOW)
  await page.goto('/')
  await readout(page).click()
  const sheet = today(page)
  await expect(sheet.getByRole('heading', { name: 'Light rain, 14 C' })).toBeVisible()
  await expect(sheet.getByText('Sunrise', { exact: true })).toBeVisible()
  await expect(sheet.getByText('Daylight', { exact: true })).toBeVisible()
  await expect(sheet.getByText(/^16 h \d\d$/)).toBeVisible()
  await expect(sheet.getByRole('list', { name: 'The hours ahead' }).getByRole('listitem')).toHaveCount(6)
  await expect(sheet.getByRole('listitem').first()).toHaveAccessibleName('Now: Light rain, 14 C')
  await expect(sheet.getByRole('definition')).toContainText([
    /^(New|Waxing|First|Full|Waning|Last)/,
    '14 km/h from the west',
    'Berlin, from your time zone',
    'Open-Meteo',
  ])

  await pickOption(sheet.getByRole('combobox', { name: 'Units' }), 'Fahrenheit')
  await expect(readout(page)).toContainText('Light rain, 56 F')
  await expect(sheet.getByRole('definition').nth(1)).toHaveText('9 mph from the west')

  await sheet.getByRole('switch', { name: 'Weather', exact: true }).click()
  await expect(readout(page)).not.toContainText('Light rain')
  await expect(sheet.getByRole('heading', { name: 'Today' })).toBeVisible()
  await expect(sheet.getByRole('list', { name: 'The hours ahead' })).toHaveCount(0)

  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
  await appHeader(page).locator('[data-slot="sky-band"]').click()
  await expect(sheet).toBeVisible()
  await sheet.getByRole('link', { name: 'Set location' }).click()
  await expect(page).toHaveURL(/#settings\/weather\.settings\/location$/)
  await expect(sheet).toHaveCount(0)
  await expect(page.getByRole('main').getByRole('textbox', { name: 'Location' })).toBeVisible()
})

test('a location set in the Weather mod moves Today and leaves the bar as it was', async ({ page, request }) => {
  await weatherOn(request)
  await request.patch('/api/mods/weather', { data: { settings: { location: '40.42, -3.7' } } })
  await mockWeather(page)
  await page.clock.setFixedTime(NOW)
  await page.goto('/')
  await expect(readout(page)).toHaveText('2:30 PMLight rain, 14 C')
  await expectQuietReadout(page)
  await readout(page).click()
  await expect(today(page).getByRole('definition').filter({ hasText: '40.4, -3.7' })).toHaveCount(1)
  await today(page).getByRole('link', { name: 'Weather mod' }).click()
  await expect(page).toHaveURL(/#settings\/weather\.settings$/)
})

test.describe('in a browser whose language reads the time in 24 hours', () => {
  test.use({ locale: 'en-GB' })

  test('the bar, the band and Today still read the time in 12-hour form', async ({ page, request }) => {
    await weatherOn(request)
    await mockWeather(page)
    await page.clock.setFixedTime(NOW)
    await page.goto('/')
    await expect(readout(page)).toHaveText('2:30 PMLight rain, 14 C')
    const band = appHeader(page)
      .locator('[data-slot="sky-band"]')
      .getByRole('img', { name: /^Daylight/ })
    await expect(band).toHaveAccessibleName(/^Daylight, 2:30 PM\. Sunrise 4:4\d AM, sunset 9:3\d PM\./)
    await readout(page).click()
    const sheet = today(page)
    await expect(sheet.getByText('2:30 PM', { exact: true })).toBeVisible()
    await expect(sheet.getByText(/^4:4\d AM$/)).toBeVisible()
    await expect(sheet.getByText(/^9:3\d PM$/)).toBeVisible()
    const hours = sheet.getByRole('list', { name: 'The hours ahead' }).getByRole('listitem')
    await expect(hours.nth(1)).toHaveAccessibleName('3 PM: Light rain, 14 C')
    await expect(hours.nth(5)).toHaveAccessibleName('7 PM: Light rain, 14 C')
  })
})
