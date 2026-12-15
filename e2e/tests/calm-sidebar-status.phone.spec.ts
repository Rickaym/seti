import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures.js'
import { appHeader, menu, menuButton, statusBar } from './support/frame.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { crowdSky, quietSky } from './support/sky-crowd.js'
import { band } from './support/weather.js'

test.afterEach(async ({ request }) => {
  await quietSky(request)
})

/** The band height on a phone: 3rem less the bottom rule. */
const BAND_PX = 47

async function bandHeight(page: Page): Promise<number> {
  await expect(band(page)).toBeVisible()
  return (await band(page).boundingBox())?.height ?? 0
}

test('on a phone the strip draws the band 47 px tall, a touch target tall', async ({ page }) => {
  await page.goto('/')
  expect(await bandHeight(page)).toBe(BAND_PX)
  await page.goto('/')
  expect(await bandHeight(page)).toBe(BAND_PX)
  await expectTouchTarget(appHeader(page).getByRole('button').first(), 'the sky')
})

test('on a phone More holds the work items and the plan as one block below the tools, health as a tile', async ({
  page,
  request,
}) => {
  await crowdSky(page, request)
  await page.goto('/')
  await menuButton(page).tap()
  const block = menu(page).locator('[data-slot="status-section"]')
  await expect(block).toHaveAttribute('data-shape', 'block')
  const tools = await menu(page).getByRole('navigation', { name: 'Tools' }).boundingBox()
  const box = await block.boundingBox()
  expect((box?.y ?? 0) >= (tools?.y ?? 0) + (tools?.height ?? 0) - 1).toBe(true)
  await expectTouchTarget(statusBar(page).getByRole('button', { name: /^Claude account/ }), 'the plan')
  await expect(statusBar(page).getByRole('button', { name: /^Disk|^Status|to check/ })).toHaveCount(0)
  const caution = menu(page)
    .getByRole('navigation', { name: 'Tools' })
    .getByRole('button', { name: '4 things to check' })
  await expectTouchTarget(caution, 'the To check tile', 'both')
  await expect(statusBar(page).getByText('Sample on')).toBeVisible()
  await expect(statusBar(page).getByRole('button', { name: /^Away/ })).toHaveCount(0)
  const away = menu(page).getByRole('navigation', { name: 'Tools' }).getByRole('button', { name: 'Away' })
  await expectTouchTarget(away, 'Away tile', 'both')
  await expect(statusBar(page).getByRole('button', { name: /^Claude account/ })).toHaveText('Logged out')
  await expect(statusBar(page).getByRole('group', { name: 'EA', exact: true })).toHaveCount(0)
  await expectFitsPhone(page, 'the Status block under More')
  await expect(statusBar(page).getByText(/missed/i)).toHaveCount(0)
})
