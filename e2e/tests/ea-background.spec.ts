import type { Page } from '@playwright/test'
import type { EaHealth } from '@seti/shared'
import {
  backgroundable,
  blockMic,
  callEnds,
  dropMic,
  launch,
  longestGap,
  mediaSession,
  micTracks,
  phoneHooks,
  pressMediaAction,
  toBackground,
} from './support/background.js'
import { botLeaves, botPings, botSays, fakeEa } from './support/fake-ea.js'
import { expect, test } from './support/fixtures.js'

test.use({ permissions: ['microphone'] })

const CALL_AUDIO = /^\d+(\.\d)?% lost, \d+(\.\d)? s filled in, direct over UDP$/

const READY: EaHealth = { ok: true, configured: true, missing: [], model: 'gpt-4.1-mini', turn: true }
const AWAY_MS = 4500

async function mockEa(page: Page) {
  await page.route('**/api/ea/health', async (route) => route.fulfill({ json: READY }))
  await page.route('**/api/ea/ice', async (route) => route.fulfill({ json: { iceServers: [] } }))
  return fakeEa(page)
}

const eaItem = (page: Page) => page.getByRole('contentinfo').getByRole('group', { name: 'EA', exact: true })
const status = (page: Page) => eaItem(page).getByTestId('ea-bar-status')

async function startCall(page: Page) {
  await page.goto('/#agents')
  await eaItem(page).getByRole('button', { name: 'Start an EA call' }).click()
  await expect(status(page)).toHaveText('Listening')
}

test('a call keeps pinging the EA in the background, and the media controls mute and hang up', async ({ page }) => {
  await backgroundable(page)
  await mockEa(page)
  const ends = callEnds(page)
  await startCall(page)
  expect(await mediaSession(page)).toEqual({ title: 'EA call', state: 'playing' })

  const from = await page.evaluate(() => Date.now())
  await toBackground(page)
  await expect.poll(async () => page.evaluate(() => Date.now())).toBeGreaterThan(from + AWAY_MS)
  const to = await page.evaluate(() => Date.now())
  expect(longestGap(await botPings(page), from, to)).toBeLessThan(3000)
  await expect(status(page)).toHaveText('Listening')
  expect(await mediaSession(page)).toEqual({ title: 'EA call', state: 'playing' })

  await pressMediaAction(page, 'togglemicrophone')
  await expect.poll(async () => (await mediaSession(page)).state).toBe('paused')
  await pressMediaAction(page, 'hangup')
  await expect(status(page)).toHaveCount(0)
  expect(await mediaSession(page)).toEqual({ title: null, state: 'none' })
  await expect.poll(() => ends).toHaveLength(1)
  expect(ends[0]).toMatchObject({ reason: 'hang-up', auto: false, hidden: true })
  expect(ends[0]?.quality).toMatchObject({ path: 'host', protocol: 'udp', reconnects: 0 })
  expect(ends[0]?.hidden_s).toBeGreaterThanOrEqual(4)

  await toBackground(page, false)
  await page.goto('/#settings/ea')
  await expect(page.getByTestId('ea-last-end')).toHaveText('Hung up, in the background')
  await expect(page.getByTestId('ea-call-audio')).toHaveText(CALL_AUDIO)
})

test('a call the EA ends on its own is recorded with its reason', async ({ page }) => {
  await mockEa(page)
  const ends = callEnds(page)
  await startCall(page)
  await botSays(page, 'server-message', { type: 'ea-call-end', reason: 'bot-idle' })
  await botLeaves(page)
  await expect(status(page)).toHaveCount(0)
  await expect.poll(() => ends).toHaveLength(1)
  expect(ends[0]).toMatchObject({ reason: 'bot-idle', hidden: false, hidden_s: null })
  await page.goto('/#settings/ea')
  await expect(page.getByTestId('ea-background-mic')).toHaveText('Not measured')
  await expect(page.getByTestId('ea-mic-chain')).toContainText('Mic service: not asked')
  await page.getByTestId('ea-background-mic').scrollIntoViewIfNeeded()
  await page.screenshot({ path: test.info().outputPath('background-mic.png') })
})

test('a page that closes during a call reports it', async ({ page, request }) => {
  await mockEa(page)
  const closed = async () => {
    const res = await request.get('/api/audit?kind=ea.call_ended')
    const { events } = ((await res.json()) as { data: { events: { detail: { reason?: string } }[] } }).data
    return events.filter((event) => event.detail.reason === 'page-closed').length
  }
  const before = await closed()
  await startCall(page)
  await page.reload()
  await expect(eaItem(page)).toBeVisible()
  await expect.poll(closed).toBe(before + 1)
})

test('opening Seti again from a link routes inside the page and keeps the call', async ({ page }) => {
  await backgroundable(page)
  await phoneHooks(page)
  await mockEa(page)
  const ends = callEnds(page)
  await startCall(page)
  await page.goto('/#ea')
  const card = page.getByRole('main').getByRole('region', { name: 'Live call' })
  await expect(card.getByTestId('ea-call-status')).toHaveText('Listening')
  await expect(card.getByText('in the background on this device')).toHaveCount(0)

  await toBackground(page)
  await launch(page, new URL('/#settings/ea', page.url()).href)
  await toBackground(page, false)
  await expect(page).toHaveURL(/#settings\/ea$/)
  await expect(status(page)).toHaveText('Listening')
  await launch(page, new URL('/', page.url()).href)
  await expect(page).toHaveURL(/#settings\/ea$/)
  await expect(status(page)).toHaveText('Listening')
  expect(ends).toEqual([])
})

test('a call whose microphone cannot reopen says the EA cannot hear, and Reconnect mends it', async ({ page }) => {
  await phoneHooks(page)
  const { offers } = await mockEa(page)
  await page.goto('/#ea')
  await page.getByRole('main').getByRole('button', { name: 'Call', exact: true }).click()
  const card = page.getByRole('main').getByRole('region', { name: 'Live call' })
  await expect(card.getByTestId('ea-call-status')).toHaveText('Listening')

  await blockMic(page)
  const opened = await dropMic(page)
  await expect(card.getByTestId('ea-call-status')).toHaveText('Cannot hear', { timeout: 20_000 })
  await expect(status(page)).toHaveText('Cannot hear')
  await expect(card.getByRole('status')).toContainText('The EA cannot hear you')
  await page.screenshot({ path: test.info().outputPath('cannot-hear.png') })
  const before = offers.length

  await blockMic(page, false)
  await card.getByRole('button', { name: 'Reconnect' }).click()
  await expect(card.getByTestId('ea-call-status')).toHaveText('Listening', { timeout: 20_000 })
  await expect(card.getByRole('status')).toHaveCount(0)
  expect((await micTracks(page)).count).toBeGreaterThan(opened)
  expect((await micTracks(page)).live).toBe(true)
  expect(offers.length).toBeGreaterThan(before)
  expect((offers.at(-1)?.postDataJSON() as { restart_pc?: boolean } | undefined)?.restart_pc).toBe(true)
})
