import type { Page } from '@playwright/test'
import type { EaHealth } from '@seti/shared'
import { backgroundable, phoneHooks, recordStatus, toBackground, zeroMic } from './support/background.js'
import { botHeard, fakeEa } from './support/fake-ea.js'
import { expect, test } from './support/fixtures.js'

test.use({ permissions: ['microphone'] })

const READY: EaHealth = { ok: true, configured: true, missing: [], model: 'gpt-4.1-mini', turn: true }

const status = (page: Page) =>
  page.getByRole('contentinfo').getByRole('group', { name: 'EA', exact: true }).getByTestId('ea-bar-status')

async function call(page: Page, { zeros = false } = {}) {
  await backgroundable(page)
  await phoneHooks(page)
  await page.route('**/api/ea/health', async (route) => route.fulfill({ json: READY }))
  await page.route('**/api/ea/ice', async (route) => route.fulfill({ json: { iceServers: [] } }))
  const { offers } = await fakeEa(page)
  await page.goto('/#agents')
  await zeroMic(page, zeros)
  await page
    .getByRole('contentinfo')
    .getByRole('group', { name: 'EA', exact: true })
    .getByRole('button', { name: 'Start an EA call' })
    .click()
  await expect(status(page)).toHaveText('Listening')
  const rebuilds = () =>
    offers.filter((offer) => (offer.postDataJSON() as { restart_pc?: boolean }).restart_pc === true).length
  return { rebuilds, seen: await recordStatus(page) }
}

/** Keeps the page in the background for `ms`, as another window in front does: timers still run. */
async function away(page: Page, ms: number) {
  const from = await page.evaluate(() => Date.now())
  await toBackground(page, true, { hold: false })
  await expect.poll(async () => page.evaluate(() => Date.now()), { timeout: ms + 10_000 }).toBeGreaterThan(from + ms)
  await toBackground(page, false)
}

/** Waits long enough after a return for the call's checks to have judged it twice. */
async function settle(page: Page) {
  const from = await page.evaluate(() => Date.now())
  await expect.poll(async () => page.evaluate(() => Date.now())).toBeGreaterThan(from + 8000)
}

test('a quiet call on a computer stays connected through 30 s and 3 min in the background', async ({ page }) => {
  test.setTimeout(300_000)
  const { rebuilds, seen } = await call(page, { zeros: true })

  await away(page, 30_000)
  await settle(page)
  await away(page, 180_000)
  await settle(page)
  await expect(status(page)).toHaveText('Listening')
  expect(await seen()).toEqual(['Listening'])
  expect(rebuilds()).toBe(0)
})

test('a call on a computer keeps hearing the user while Seti is in the background', async ({ page }) => {
  test.setTimeout(90_000)
  const { rebuilds, seen } = await call(page)
  const before = await botHeard(page)
  await away(page, 30_000)
  const after = await botHeard(page)
  expect(after.packets).toBeGreaterThan(before.packets + 1000)
  expect(after.energy).toBeGreaterThan(before.energy + 1)
  await settle(page)
  expect(await seen()).toEqual(['Listening'])
  expect(rebuilds()).toBe(0)
})
