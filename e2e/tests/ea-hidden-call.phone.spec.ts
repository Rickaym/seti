import type { EaHealth } from '@seti/shared'
import { backgroundable, micTracks, phoneHooks, recordStatus, toBackground, zeroMic } from './support/background.js'
import { fakeEa } from './support/fake-ea.js'
import { expect, test } from './support/fixtures.js'

test.use({ permissions: ['microphone'] })

const READY: EaHealth = { ok: true, configured: true, missing: [], model: 'gpt-4.1-mini', turn: true }

test('a phone call whose microphone sent only zeros while frozen reopens it quietly on return', async ({ page }) => {
  await backgroundable(page)
  await phoneHooks(page)
  await page.route('**/api/ea/health', async (route) => route.fulfill({ json: READY }))
  await page.route('**/api/ea/ice', async (route) => route.fulfill({ json: { iceServers: [] } }))
  const { offers } = await fakeEa(page)
  await page.goto('/#ea')
  await zeroMic(page)
  const main = page.getByRole('main')
  await main.getByRole('button', { name: 'Call', exact: true }).tap()
  const state = main.getByRole('region', { name: 'Live call' }).getByTestId('ea-call-status')
  await expect(state).toHaveText('Listening')
  const seen = await recordStatus(page)
  const opened = (await micTracks(page)).count

  const from = await page.evaluate(() => Date.now())
  await toBackground(page)
  await expect.poll(async () => page.evaluate(() => Date.now())).toBeGreaterThan(from + 5500)
  await page.evaluate(() => document.dispatchEvent(new Event('resume')))
  await zeroMic(page, false)
  await toBackground(page, false)

  await expect.poll(async () => (await micTracks(page)).count, { timeout: 10_000 }).toBe(opened + 1)
  expect((await micTracks(page)).live).toBe(true)
  await expect(state).toHaveText('Listening')
  expect(await seen()).toEqual(['Listening'])
  expect(offers.some((offer) => (offer.postDataJSON() as { restart_pc?: boolean }).restart_pc === true)).toBe(false)
})
