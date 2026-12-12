import type { Page } from '@playwright/test'
import { facesLoaded, fontOf, startCalm } from './support/calm-layout.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectSwitchTarget } from './support/phone-layout.js'

const html = (page: Page) => page.locator('html')
const calmSwitch = (page: Page) => page.getByRole('main').getByRole('switch', { name: 'Calm layout' })

test('the phone starts in the Calm layout and turns it off and on from Settings, General', async ({ page }) => {
  await page.goto('/#settings/general')
  await expect(calmSwitch(page)).toHaveAttribute('aria-checked', 'true')
  await expect(html(page)).toHaveAttribute('data-layout', 'calm')
  expect(await fontOf(html(page))).toMatch(/^"Instrument Sans Variable"/)
  expect(await facesLoaded(page, 'Instrument Sans Variable')).toBeGreaterThan(0)
  await expectSwitchTarget(calmSwitch(page), 'Calm layout switch')
  await expectFitsPhone(page, 'Settings, General in the Calm layout')

  await calmSwitch(page).tap()
  await expect(html(page)).not.toHaveAttribute('data-layout')
  expect(await fontOf(html(page))).toMatch(/^"JetBrains Mono Variable"/)

  await page.reload()
  await expect(calmSwitch(page)).toHaveAttribute('aria-checked', 'false')
  await calmSwitch(page).tap()
  await expect(html(page)).toHaveAttribute('data-layout', 'calm')
})

test('the phone tab bar marks the current tab and More titles its page in Calm', async ({ page }) => {
  await startCalm(page)
  await page.goto('/#home')
  await expect(html(page)).toHaveAttribute('data-layout', 'calm')
  const tabs = page.getByRole('navigation', { name: 'Tabs' })
  await expect(tabs.getByRole('button', { name: 'Home' })).toHaveAttribute('aria-current', 'page')
  await tabs.getByRole('button', { name: 'More' }).tap()
  await expect(tabs.getByRole('button', { name: 'More' })).toHaveAttribute('aria-current', 'page')
  const heading = page.getByRole('region', { name: 'More' }).getByRole('heading', { name: 'More' })
  expect(await fontOf(heading)).toMatch(/^"Instrument Sans Variable"/)
  await expectFitsPhone(page, 'More in the Calm layout')
})
