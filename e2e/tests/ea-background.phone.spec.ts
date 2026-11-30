import type { Page } from '@playwright/test'
import type { EaHealth } from '@seti/shared'
import {
  backgroundable,
  blockMic,
  callEnds,
  dropMic,
  longestGap,
  mediaSession,
  micTracks,
  notifications,
  phoneHooks,
  pressMediaAction,
  pressNotice,
  shownNotices,
  toBackground,
} from './support/background.js'
import { botDrops, botPings, fakeEa } from './support/fake-ea.js'
import { expect, test } from './support/fixtures.js'

test.use({ permissions: ['microphone'] })

const CALL_AUDIO = /^\d+(\.\d)?% lost, \d+(\.\d)? s filled in, direct over UDP$/

const READY: EaHealth = { ok: true, configured: true, missing: [], model: 'gpt-4.1-mini', turn: true }

const eaItem = (page: Page) => page.getByRole('contentinfo').getByRole('group', { name: 'EA', exact: true })

test('a phone call stays live after switching apps, and the media controls hang it up', async ({ page }) => {
  await backgroundable(page)
  await page.route('**/api/ea/health', async (route) => route.fulfill({ json: READY }))
  await page.route('**/api/ea/ice', async (route) => route.fulfill({ json: { iceServers: [] } }))
  await fakeEa(page)
  const ends = callEnds(page)
  await page.goto('/#ea')
  const main = page.getByRole('main')
  await main.getByRole('button', { name: 'Call', exact: true }).tap()
  const card = main.getByRole('region', { name: 'Live call' })
  await expect(card.getByTestId('ea-call-status')).toHaveText('Listening')

  const from = await page.evaluate(() => Date.now())
  await toBackground(page)
  await expect.poll(async () => page.evaluate(() => Date.now())).toBeGreaterThan(from + 4500)
  const to = await page.evaluate(() => Date.now())
  expect(longestGap(await botPings(page), from, to)).toBeLessThan(3000)
  await expect(card.getByTestId('ea-call-status')).toHaveText('Listening')
  expect(await mediaSession(page)).toEqual({ title: 'EA call', state: 'playing' })

  await pressMediaAction(page, 'pause')
  await expect(card.getByRole('button', { name: 'Mute', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await pressMediaAction(page, 'play')
  await expect(card.getByRole('button', { name: 'Mute', exact: true })).toHaveAttribute('aria-pressed', 'false')
  await pressMediaAction(page, 'stop')
  await expect(card).toHaveCount(0)
  await expect.poll(() => ends).toHaveLength(1)
  expect(ends[0]).toMatchObject({ reason: 'hang-up', hidden: true })

  await toBackground(page, false)
  await page.goto('/#settings/ea')
  await expect(page.getByTestId('ea-last-end')).toHaveText('Hung up, in the background')
  await expect(page.getByTestId('ea-call-audio')).toHaveText(CALL_AUDIO)
  await expect(eaItem(page).getByTestId('ea-bar')).toHaveCount(0)
})

test('a phone call says the EA cannot hear it in the background, and reopens a dropped microphone', async ({
  page,
}) => {
  await backgroundable(page)
  await phoneHooks(page)
  await page.route('**/api/ea/health', async (route) => route.fulfill({ json: READY }))
  await page.route('**/api/ea/ice', async (route) => route.fulfill({ json: { iceServers: [] } }))
  await fakeEa(page)
  await page.goto('/#ea')
  const main = page.getByRole('main')
  await main.getByRole('button', { name: 'Call', exact: true }).tap()
  const card = main.getByRole('region', { name: 'Live call' })
  await expect(card.getByTestId('ea-call-status')).toHaveText('Listening')
  await expect(card).toContainText('The EA cannot hear you while Seti is in the background on this device')
  await page.screenshot({ path: test.info().outputPath('background-line.png') })

  const from = await page.evaluate(() => Date.now())
  await toBackground(page)
  const opened = await dropMic(page)
  await expect.poll(async () => page.evaluate(() => Date.now())).toBeGreaterThan(from + 5500)
  await toBackground(page, false)
  await expect(page.getByText(/^You were away for \d+ s; the EA could not hear you$/)).toBeVisible()
  await expect.poll(async () => (await micTracks(page)).live).toBe(true)
  expect((await micTracks(page)).count).toBeGreaterThan(opened)
  await expect(card.getByTestId('ea-call-status')).toHaveText('Listening')
  await page.screenshot({ path: test.info().outputPath('away-note.png') })
  await page.goto('/#settings/ea')
  await expect(page.getByTestId('ea-background-mic')).toHaveText('Silenced')
  await page.getByTestId('ea-background-mic').scrollIntoViewIfNeeded()
  await page.screenshot({ path: test.info().outputPath('background-mic.png') })
})

test('an Android call shows a notification whose Hang up ends the call', async ({ page }) => {
  test.skip(!(await page.evaluate(() => navigator.userAgent.includes('Android'))), 'Android shows it')
  await notifications(page)
  await page.route('**/api/ea/health', async (route) => route.fulfill({ json: READY }))
  await page.route('**/api/ea/ice', async (route) => route.fulfill({ json: { iceServers: [] } }))
  await fakeEa(page)
  await page.goto('/#ea')
  const main = page.getByRole('main')
  await main.getByRole('button', { name: 'Call', exact: true }).tap()
  const card = main.getByRole('region', { name: 'Live call' })
  await expect(card.getByTestId('ea-call-status')).toHaveText('Listening')
  await expect.poll(async () => shownNotices(page)).toEqual(['Call with the EA: Microphone on'])
  await page.goto('/#settings/ea')
  const chain = page.getByTestId('ea-mic-chain')
  await expect(chain).toContainText('Notifications: allowed')
  await expect(chain.locator('li').nth(1)).toHaveText('Call notice: shown')
  await expect(chain).toContainText('App hold: no Seti app')
  await chain.scrollIntoViewIfNeeded()
  await page.screenshot({ path: test.info().outputPath('mic-chain.png') })
  await page.goto('/#ea')

  await pressNotice(page, 'ea-mute')
  await expect.poll(async () => shownNotices(page)).toEqual(['Call with the EA: Muted'])
  await pressNotice(page, 'ea-hang-up')
  await expect(card).toHaveCount(0)
  await expect.poll(async () => shownNotices(page)).toEqual([])
})

test('a phone call whose microphone cannot reopen says so, and Reconnect mends it with a tap', async ({ page }) => {
  await phoneHooks(page)
  await page.route('**/api/ea/health', async (route) => route.fulfill({ json: READY }))
  await page.route('**/api/ea/ice', async (route) => route.fulfill({ json: { iceServers: [] } }))
  await fakeEa(page)
  await page.goto('/#ea')
  const main = page.getByRole('main')
  await main.getByRole('button', { name: 'Call', exact: true }).tap()
  const card = main.getByRole('region', { name: 'Live call' })
  await expect(card.getByTestId('ea-call-status')).toHaveText('Listening')

  await blockMic(page)
  await dropMic(page)
  await expect(card.getByTestId('ea-call-status')).toHaveText('Cannot hear', { timeout: 20_000 })
  const reconnect = card.getByRole('button', { name: 'Reconnect' })
  expect((await reconnect.boundingBox())?.height).toBeGreaterThanOrEqual(44)
  await page.screenshot({ path: test.info().outputPath('cannot-hear.png') })

  await blockMic(page, false)
  await reconnect.tap()
  await expect(card.getByTestId('ea-call-status')).toHaveText('Listening', { timeout: 20_000 })
  await expect(card.getByText('The EA cannot hear you', { exact: true })).toHaveCount(0)
})

async function callOnPhone(page: Page) {
  await backgroundable(page)
  await phoneHooks(page)
  await page.route('**/api/ea/health', async (route) => route.fulfill({ json: READY }))
  await page.route('**/api/ea/ice', async (route) => route.fulfill({ json: { iceServers: [] } }))
  const ea = await fakeEa(page)
  const ends = callEnds(page)
  await page.goto('/#ea')
  const main = page.getByRole('main')
  await main.getByRole('button', { name: 'Call', exact: true }).tap()
  const card = main.getByRole('region', { name: 'Live call' })
  await expect(card.getByTestId('ea-call-status')).toHaveText('Listening')
  return { ...ea, ends, main, card }
}

test('a phone call that slept hears again on return', async ({ page }) => {
  const { offers, ends, card } = await callOnPhone(page)
  const from = await page.evaluate(() => Date.now())
  await toBackground(page)
  const opened = await dropMic(page)
  await botDrops(page)
  await expect.poll(async () => page.evaluate(() => Date.now())).toBeGreaterThan(from + 5500)
  await toBackground(page, false)
  await expect.poll(async () => (await micTracks(page)).live, { timeout: 5000 }).toBe(true)
  expect((await micTracks(page)).count).toBeGreaterThan(opened)
  await expect
    .poll(() => offers.some((offer) => (offer.postDataJSON() as { restart_pc?: boolean }).restart_pc === true))
    .toBe(true)
  await expect(card.getByTestId('ea-call-status')).toHaveText('Listening', { timeout: 20_000 })
  await expect(card.getByText('The EA cannot hear you', { exact: true })).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath('heard-again.png') })
  expect(ends).toEqual([])
})

test.describe('when the EA ended the call meanwhile', () => {
  test.use({ allowedHttpStatuses: [410], allowedConsoleErrors: [/WebRTC offer rejected with status 410/] })

  test('a phone call the EA ended while the phone slept ends on return, as ended by the EA', async ({ page }) => {
    const { endSession, ends, main, card } = await callOnPhone(page)
    await toBackground(page)
    endSession()
    await botDrops(page)
    await toBackground(page, false)
    await expect(card).toHaveCount(0, { timeout: 20_000 })
    await expect(main.getByRole('button', { name: 'Call', exact: true })).toBeVisible()
    await expect.poll(() => ends).toHaveLength(1)
    expect(ends[0]).toMatchObject({ reason: 'server-closed' })
  })
})
