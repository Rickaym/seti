import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures.js'
import { appHeader, stripText } from './support/frame.js'
import { setModEnabled } from './support/mods.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { mockWeather, NOW, resetWeatherMod, weatherOn } from './support/weather.js'

const skyBand = (page: Page) =>
  appHeader(page)
    .locator('[data-slot="sky-band"]')
    .getByRole('img', { name: /^Daylight/ })

test.use({ layout: 'calm' })

test.afterEach(async ({ request }) => {
  await resetWeatherMod(request)
})

test('the phone strip draws the day with or without the Weather mod, and the weather once on', async ({
  page,
  request,
}) => {
  await setModEnabled(request, 'weather', false)
  await mockWeather(page)
  await page.clock.setFixedTime(NOW)
  await page.goto('/')
  await expect(skyBand(page)).toHaveAccessibleName(/^Daylight, 02:30 PM\. Sunrise .+, sunset .+$/)
  await expect(skyBand(page)).toHaveAttribute('data-weather', 'absent')
  expect(await stripText(page)).toBe('')
  const box = await skyBand(page).boundingBox()
  expect(box?.width ?? 0).toBeGreaterThan(150)
  await expectFitsPhone(page, 'the sky strip with the Weather mod off')

  await setModEnabled(request, 'weather', true)
  await weatherOn(request)
  await page.reload()
  await expect(skyBand(page)).toHaveAccessibleName(/\. Light rain, 14 C$/)
  await expect(skyBand(page).locator('canvas')).toHaveCount(3)

  await page.goto('/?weather=snow')
  await expect(skyBand(page)).toHaveAccessibleName(/\. Snow, -2 C$/)
  expect(await stripText(page)).toBe('')
  await expectFitsPhone(page, 'the sky strip with snow')
})
