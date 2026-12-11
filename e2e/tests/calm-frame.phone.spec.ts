import type { Page } from '@playwright/test'
import { seedIdleAgent } from './support/agent-chrome.js'
import { startCalm } from './support/calm-layout.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'

const tabs = (page: Page) => page.getByRole('navigation', { name: 'Tabs' })
const tab = (page: Page, name: string) => tabs(page).getByRole('button', { name, exact: true })
const more = (page: Page) => page.getByRole('region', { name: 'More' })
const eaRow = (page: Page) =>
  more(page).locator('button:not([data-slot="status-section"] *)').getByText('EA', { exact: true }).first()
const hashOf = (page: Page) => new URL(page.url()).hash

test('the phone shows the sky strip and four tabs, and an open agent takes the whole screen', async ({ page }) => {
  await startCalm(page)
  const id = await seedIdleAgent('Phone frame agent')
  await page.goto('/')
  await expect(page.getByRole('banner').locator('[data-slot="sky-status"]')).toBeAttached()
  await expect(page.getByRole('button', { name: 'Menu' })).toHaveCount(0)
  await expect(tabs(page).getByRole('button')).toHaveText(['Agents', 'Home', 'Requests', 'More'])
  await expect(tab(page, 'Home')).toHaveAttribute('aria-current', 'page')
  for (const name of ['Agents', 'Home', 'Requests', 'More']) {
    await expectTouchTarget(tab(page, name), `${name} tab`, 'both')
  }
  await expectFitsPhone(page, 'Home in the Calm frame')

  await tab(page, 'Agents').tap()
  await expect.poll(() => hashOf(page)).toBe('#agents')
  await expect(tab(page, 'Agents')).toHaveAttribute('aria-current', 'page')
  await page.getByText('Phone frame agent').tap()
  await expect.poll(() => hashOf(page)).toBe(`#agents/${id}`)
  await expect(tabs(page)).toHaveCount(0)
  await page.goBack()
  await expect(tab(page, 'Agents')).toHaveAttribute('aria-current', 'page')
})

test('More holds the tools, the EA and the pad, and opens Settings as a list then a page', async ({ page }) => {
  await startCalm(page)
  await page.goto('/#home')
  await tab(page, 'More').tap()
  await expect(more(page)).toBeVisible()
  await expect(tab(page, 'More')).toHaveAttribute('aria-current', 'page')
  const grid = more(page).getByRole('navigation', { name: 'Tools' })
  for (const name of ['Terminals', 'Context', 'Settings']) {
    await expectTouchTarget(grid.getByRole('button', { name, exact: true }), `${name} tile`, 'both')
  }
  await expect(more(page).getByRole('textbox', { name: 'Pad' })).toBeVisible()
  await expect(eaRow(page)).toBeVisible()
  await expectFitsPhone(page, 'More in the Calm frame')

  await grid.getByRole('button', { name: 'Settings', exact: true }).tap()
  await expect.poll(() => hashOf(page)).toBe('#settings')
  await expect(more(page)).toHaveCount(0)
  await expect(tab(page, 'More')).toHaveAttribute('aria-current', 'page')
  await page.getByRole('navigation', { name: 'Settings pages' }).getByRole('button', { name: 'General' }).tap()
  await expect.poll(() => hashOf(page)).toBe('#settings/general')
  await expect(page.getByRole('main').getByRole('switch', { name: 'Calm layout' })).toBeVisible()
  await expect(tabs(page)).toHaveCount(0)

  await page.goBack()
  await tab(page, 'More').tap()
  await eaRow(page).tap()
  await expect.poll(() => hashOf(page)).toBe('#ea')
  await expect(more(page)).toHaveCount(0)
})

test('with the Calm layout off the phone keeps its menu and has no tab bar', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('button', { name: 'Menu' })).toBeVisible()
  await expect(tabs(page)).toHaveCount(0)
})
