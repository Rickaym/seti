import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures.js'
import { appHeader } from './support/frame.js'
import { pickOption } from './support/select.js'
import { mockWeather, NOW, resetWeatherMod, weatherOn } from './support/weather.js'

const readout = (page: Page) => appHeader(page).locator('[data-slot="sky-readout"]')
const today = (page: Page) => page.getByRole('dialog', { name: 'Today' })

test.use({ layout: 'calm' })

test.afterEach(async ({ request }) => {
  await resetWeatherMod(request)
})

test('beside the band the sky bar names the time, the next sun event, and the weather once on', async ({
  page,
  request,
}) => {
  await mockWeather(page)
  await page.clock.setFixedTime(NOW)
  await page.goto('/')
  await expect(readout(page)).toHaveText(/^02:30 PMSunset 09:3\d PM$/)

  await weatherOn(request)
  await page.reload()
  await expect(readout(page)).toHaveText(/^02:30 PMLight rain, 14 CSunset 09:3\d PMTime zone$/)
  await expect(readout(page).locator('svg.lucide-cloud-rain')).toHaveCount(1)

  await page.clock.setFixedTime(new Date('2026-06-21T23:10:00+02:00'))
  await page.reload()
  await expect(readout(page)).toContainText(/Sunrise 04:4\d AM/)
})

test('while the forecast loads or is missing the words say so, in the text colour', async ({ page, request }) => {
  await weatherOn(request)
  await page.route(/\/api\/mods\/weather\/forecast\?/, () => undefined)
  await page.clock.setFixedTime(NOW)
  await page.goto('/')
  await expect(readout(page)).toContainText('Weather...')
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await page.route(/\/api\/mods\/weather\/forecast\?/, async (route) => {
    await route.fulfill({ json: { data: null, meta: {} } })
  })
  await page.reload()
  await expect(readout(page)).toContainText('No forecast')
  await expect(readout(page).locator('svg.lucide-cloud-off')).toHaveCount(1)
  const colour = await readout(page).evaluate((node) => getComputedStyle(node).color)
  const failure = await page.evaluate(() => {
    const probe = document.createElement('span')
    probe.style.color = 'var(--destructive)'
    document.body.append(probe)
    const value = getComputedStyle(probe).color
    probe.remove()
    return value
  })
  expect(colour).not.toBe(failure)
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

test('a location set in the Weather mod takes the Time zone mark away and moves Today', async ({ page, request }) => {
  await weatherOn(request)
  await request.patch('/api/mods/weather', { data: { settings: { location: '40.42, -3.7' } } })
  await mockWeather(page)
  await page.clock.setFixedTime(NOW)
  await page.goto('/')
  await expect(readout(page)).not.toContainText('Time zone')
  await readout(page).click()
  await expect(today(page).getByRole('definition').filter({ hasText: '40.4, -3.7' })).toHaveCount(1)
  await today(page).getByRole('link', { name: 'Weather mod' }).click()
  await expect(page).toHaveURL(/#settings\/weather\.settings$/)
})
