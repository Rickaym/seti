import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures.js'
import { appHeader, menu, menuButton, startLayout, statusBar } from './support/frame.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { crowdSky, quietSky } from './support/sky-crowd.js'
import { band } from './support/weather.js'

test.afterEach(async ({ request }) => {
  await quietSky(request)
})

/** The classic header's band height on a phone, which the Calm strip keeps. */
const CLASSIC_BAND = 47

async function bandHeight(page: Page): Promise<number> {
  await expect(band(page)).toBeVisible()
  return (await band(page).boundingBox())?.height ?? 0
}

test('on a phone the Calm strip draws the band at the classic height, a touch target tall', async ({ page }) => {
  await page.goto('/')
  expect(await bandHeight(page)).toBe(CLASSIC_BAND)
  await startLayout(page.context(), 'calm')
  await page.goto('/')
  expect(await bandHeight(page)).toBe(CLASSIC_BAND)
  await expectTouchTarget(appHeader(page).getByRole('button').first(), 'the sky')
})

test('on a phone More holds the status items as one block below the tools', async ({ page, request }) => {
  await startLayout(page.context(), 'calm')
  await crowdSky(page, request)
  await page.goto('/')
  await menuButton(page).tap()
  const block = menu(page).locator('[data-slot="status-section"]')
  await expect(block).toHaveAttribute('data-shape', 'block')
  const tools = await menu(page).getByRole('navigation', { name: 'Tools' }).boundingBox()
  const box = await block.boundingBox()
  expect((box?.y ?? 0) >= (tools?.y ?? 0) + (tools?.height ?? 0) - 1).toBe(true)
  for (const name of ['12 missed', 'Away off', 'Disk filling up', /^Claude account/, /^Status:/]) {
    await expectTouchTarget(statusBar(page).getByRole('button', { name }).first(), String(name))
  }
  await expect(statusBar(page).getByText('Sample on')).toBeVisible()
  await expect(statusBar(page).getByRole('button', { name: 'Away off' })).toHaveText('Away')
  await expect(statusBar(page).getByRole('button', { name: /^Claude account/ })).toHaveText('Logged out')
  await expect(statusBar(page).getByRole('group', { name: 'EA', exact: true })).toHaveCount(0)
  await expectFitsPhone(page, 'the Status block under More')
  await statusBar(page).getByRole('button', { name: '12 missed' }).tap()
  await expect(page).toHaveURL(/#requests/)
})
