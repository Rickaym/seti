import type { Page } from '@playwright/test'
import { seedIdleAgent } from './support/agent-chrome.js'
import { readyEaHealth } from './support/calm-ea.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'

const tabs = (page: Page) => page.getByRole('navigation', { name: 'Tabs' })
const tab = (page: Page, name: string) => tabs(page).getByRole('button', { name, exact: true })
const more = (page: Page) => page.getByRole('region', { name: 'More' })
const eaRow = (page: Page) =>
  more(page).locator('button:not([data-slot="status-section"] *)').getByText('EA', { exact: true }).first()
const hashOf = (page: Page) => new URL(page.url()).hash

test('the phone shows the sky strip and four tabs, and an open agent takes the whole screen', async ({ page }) => {
  const id = await seedIdleAgent('Phone frame agent')
  await page.goto('/')
  await expect(page.getByRole('banner').locator('[data-slot="sky-status"]')).toBeAttached()
  await expect(page.getByRole('button', { name: 'Menu' })).toHaveCount(0)
  // A count from an agent an earlier spec in this worker left waiting may lead a tab's text.
  await expect(tabs(page).getByRole('button')).toHaveText([/Agents$/, /Home$/, 'New agent', /Requests$/, /More$/])
  await expect(tab(page, 'Home')).toHaveAttribute('aria-current', 'page')
  for (const name of ['Agents', 'Home', 'Requests', 'More']) {
    await expectTouchTarget(tab(page, name), `${name} tab`, 'both')
  }
  await expectFitsPhone(page, 'Home')

  await tab(page, 'Agents').tap()
  await expect.poll(() => hashOf(page)).toBe('#agents')
  await expect(tab(page, 'Agents')).toHaveAttribute('aria-current', 'page')
  await page.getByText('Phone frame agent').tap()
  await expect.poll(() => hashOf(page)).toBe(`#agents/${id}`)
  await expect(tabs(page)).toHaveCount(0)
  await page.goBack()
  await expect(tab(page, 'Agents')).toHaveAttribute('aria-current', 'page')
})

test('New agent sits between the tabs, filled and never current, and opens the start page', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 })
  await page.goto('/#agents')
  const button = tab(page, 'New agent')
  await expectTouchTarget(button, 'New agent', 'both')
  await expect(button).not.toHaveAttribute('aria-current')
  expect(await button.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)')
  for (const name of ['Agents', 'Home', 'Requests', 'More']) {
    expect(await tab(page, name).evaluate((el) => el.scrollWidth - el.clientWidth), `${name} fits`).toBe(0)
  }
  await expectFitsPhone(page, 'tab bar at 360 px')

  await button.tap()
  await expect.poll(() => hashOf(page)).toBe('#agents/new')
  await expect(page.getByRole('main').getByRole('heading', { name: /^Your move/ })).toBeVisible()
})

test('More holds the tools, the EA and the pad, and opens Settings as a list then a page', async ({ page }) => {
  await readyEaHealth(page)
  await page.goto('/#home')
  await tab(page, 'More').tap()
  await expect(more(page)).toBeVisible()
  await expect(tab(page, 'More')).toHaveAttribute('aria-current', 'page')
  const grid = more(page).getByRole('navigation', { name: 'Tools' })
  for (const name of ['Away', 'Terminal', 'Context', 'Settings']) {
    await expectTouchTarget(grid.getByRole('button', { name, exact: true }), `${name} tile`, 'both')
  }
  await expect(more(page).getByRole('textbox', { name: 'Pad' })).toBeVisible()
  await expect(eaRow(page)).toBeVisible()
  await expectFitsPhone(page, 'More')

  await grid.getByRole('button', { name: 'Settings', exact: true }).tap()
  await expect.poll(() => hashOf(page)).toBe('#settings')
  await expect(more(page)).toHaveCount(0)
  await expect(tab(page, 'More')).toHaveAttribute('aria-current', 'page')
  await page.getByRole('navigation', { name: 'Settings pages' }).getByRole('button', { name: 'General' }).tap()
  await expect.poll(() => hashOf(page)).toBe('#settings/general')
  await expect(page.getByRole('main').getByRole('switch', { name: 'Group calls' })).toBeVisible()
  await expect(tabs(page)).toHaveCount(0)

  await page.goBack()
  await tab(page, 'More').tap()
  await eaRow(page).tap()
  await expect.poll(() => hashOf(page)).toBe('#ea')
  await expect(more(page)).toHaveCount(0)
})
