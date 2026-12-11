import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures.js'
import { appHeader, stripText } from './support/frame.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { tapOption } from './support/select.js'
import { mockWeather, NOW, resetWeatherMod, weatherOn } from './support/weather.js'

const today = (page: Page) => page.getByRole('dialog', { name: 'Today' })

test.use({ layout: 'calm' })

test.afterEach(async ({ request }) => {
  await resetWeatherMod(request)
})

test('on a phone the strip is the band alone, named for screen readers, and opens Today as a sheet', async ({
  page,
  request,
}) => {
  await mockWeather(page)
  await page.clock.setFixedTime(NOW)
  await page.goto('/')
  const band = appHeader(page).getByRole('button', { name: /^Today: / })
  await expect(band).toHaveAccessibleName('Today: 02:30 PM')
  expect(await stripText(page)).toBe('')

  await weatherOn(request)
  await page.reload()
  await expect(band).toHaveAccessibleName('Today: Light rain, 14 C')
  expect(await stripText(page)).toBe('')
  await band.click()
  const sheet = today(page)
  await expect(sheet.getByRole('heading', { name: 'Light rain, 14 C' })).toBeVisible()
  await expect(sheet.getByText('Sunrise', { exact: true })).toBeVisible()
  await expect(sheet.getByRole('list', { name: 'The hours ahead' }).getByRole('listitem')).toHaveCount(6)
  await expectFitsPhone(page, 'Today on a phone')

  await tapOption(sheet.getByRole('combobox', { name: 'Units' }), 'Fahrenheit')
  await expect(sheet.getByRole('heading', { name: 'Light rain, 56 F' })).toBeVisible()
  await sheet.getByRole('link', { name: 'Weather mod' }).click()
  await expect(page).toHaveURL(/#settings\/weather\.settings$/)
  await expect(sheet).toHaveCount(0)
  await expect(band).toHaveAccessibleName('Today: Light rain, 56 F')
})
