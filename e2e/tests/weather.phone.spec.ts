import { expect, test } from './support/fixtures.js'
import { settingsNav } from './support/frame.js'
import { modToggle } from './support/mods.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { tapOption } from './support/select.js'
import { band, mockWeather, NOW, resetWeatherMod, weatherOn } from './support/weather.js'

test.beforeEach(async ({ request }) => {
  await weatherOn(request)
})

test.afterEach(async ({ request }) => {
  await resetWeatherMod(request)
})

test('on a phone the Weather mod draws the weather on the band, sets it up, and turns off and on again', async ({
  page,
}) => {
  await mockWeather(page)
  await page.clock.setFixedTime(NOW)
  await page.goto('/#settings')
  await expect(band(page)).toHaveAccessibleName(/Light rain, 14 C$/)
  const main = page.getByRole('main')
  const nav = settingsNav(page)

  await nav.getByRole('button', { name: 'Weather' }).click()
  await expect(main.getByRole('heading', { name: 'Weather', level: 2 })).toBeVisible()
  await tapOption(main.getByRole('combobox', { name: 'Units' }), 'Fahrenheit')
  await expect(band(page)).toHaveAccessibleName(/Light rain, 56 F$/)
  await expectFitsPhone(page, 'the Weather settings')

  await page.goto('/#settings/mods')
  await modToggle(page, 'Weather').scrollIntoViewIfNeeded()
  await modToggle(page, 'Weather').click()
  await expect(modToggle(page, 'Weather')).toHaveAttribute('aria-pressed', 'false')
  await expect(band(page)).toHaveAccessibleName(/sunset \d{1,2}:\d\d PM$/)
  await expect(band(page).locator('canvas')).toHaveCount(0)

  await modToggle(page, 'Weather').click()
  await expect(band(page)).toHaveAccessibleName(/Light rain, 56 F$/)
  await expectFitsPhone(page, 'mods settings with the weather back on')
})
