import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures.js'
import { appHeader } from './support/frame.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { tapOption } from './support/select.js'
import { mockWeather, NOW, resetWeatherMod, weatherOn } from './support/weather.js'

const readout = (page: Page) => appHeader(page).locator('[data-slot="sky-readout"]')
const today = (page: Page) => page.getByRole('dialog', { name: 'Today' })

test.use({ layout: 'calm' })

test.afterEach(async ({ request }) => {
  await resetWeatherMod(request)
})

test('on a phone the strip names the weather or the time and opens Today as a sheet', async ({ page, request }) => {
  await mockWeather(page)
  await page.clock.setFixedTime(NOW)
  await page.goto('/')
  await expect(readout(page)).toHaveText('02:30 PM')
  await expect(readout(page)).not.toContainText(/Sunset|Sunrise|Time zone/)

  await weatherOn(request)
  await page.reload()
  await expect(readout(page)).toHaveText('Light rain, 14 C')
  await readout(page).click()
  const sheet = today(page)
  await expect(sheet.getByRole('heading', { name: 'Light rain, 14 C' })).toBeVisible()
  await expect(sheet.getByRole('list', { name: 'The hours ahead' }).getByRole('listitem')).toHaveCount(6)
  await expectFitsPhone(page, 'Today on a phone')

  await tapOption(sheet.getByRole('combobox', { name: 'Units' }), 'Fahrenheit')
  await expect(sheet.getByRole('heading', { name: 'Light rain, 56 F' })).toBeVisible()
  await sheet.getByRole('link', { name: 'Weather mod' }).click()
  await expect(page).toHaveURL(/#settings\/weather\.settings$/)
  await expect(sheet).toHaveCount(0)
  await expect(readout(page)).toHaveText('Light rain, 56 F')
})
