import type { Page } from '@playwright/test'
import { facesLoaded, fontOf, startCalm, tokenColour } from './support/calm-layout.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectSwitchTarget } from './support/phone-layout.js'

const html = (page: Page) => page.locator('html')
const calmSwitch = (page: Page) => page.getByRole('main').getByRole('switch', { name: 'Calm layout' })

test('the phone turns the Calm layout on and off from Settings, General', async ({ page }) => {
  await page.goto('/#settings/general')
  await expect(calmSwitch(page)).toHaveAttribute('aria-checked', 'false')
  await expect(html(page)).not.toHaveAttribute('data-layout')
  await expectSwitchTarget(calmSwitch(page), 'Calm layout switch')

  await calmSwitch(page).tap()
  await expect(html(page)).toHaveAttribute('data-layout', 'calm')
  expect(await fontOf(html(page))).toMatch(/^"Instrument Sans Variable"/)
  expect(await facesLoaded(page, 'Instrument Sans Variable')).toBeGreaterThan(0)
  await expectFitsPhone(page, 'Settings, General in the Calm layout')

  await page.reload()
  await expect(calmSwitch(page)).toHaveAttribute('aria-checked', 'true')
  await calmSwitch(page).tap()
  await expect(html(page)).not.toHaveAttribute('data-layout')
  expect(await fontOf(html(page))).toMatch(/^"JetBrains Mono Variable"/)
})

test('the phone menu marks the current section in the selection colour in Calm', async ({ page }) => {
  await startCalm(page)
  await page.goto('/#settings/general')
  await expect(html(page)).toHaveAttribute('data-layout', 'calm')
  await page.getByRole('button', { name: 'Menu' }).tap()
  const menu = page.getByRole('dialog')
  const current = menu.locator('[aria-current="page"]')
  await expect(current).toHaveCSS('background-color', await tokenColour(page, '--accent'))
  expect(await fontOf(menu.getByRole('heading', { name: 'SETI' }))).toMatch(/^"Source Serif 4 Variable"/)
  await expectFitsPhone(page, 'the menu in the Calm layout')
})
