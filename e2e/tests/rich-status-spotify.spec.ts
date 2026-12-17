import type { Page } from '@playwright/test'
import { EA_HEADERS } from './support/env.js'
import { expect, test } from './support/fixtures.js'
import { sidebar } from './support/frame.js'
import { midMorningZone, resetRichStatus, richStatusOn } from './support/mods.js'

const card = (page: Page) => sidebar(page).locator('[data-slot="sidebar-card"][aria-label="Your status"]')
const CLIENT_ID = 'e2e-spotify-client-0001'

test.use({ timezoneId: midMorningZone() })

test.afterEach(async ({ request }) => {
  await resetRichStatus(request)
})

test('Spotify starts off, and its setup gives the redirect URI, takes the client ID and connects', async ({
  page,
  request,
}) => {
  await richStatusOn(request, false)
  await page.goto('/#settings/rich-status.settings')
  const main = page.getByRole('main')
  const spotify = main.getByRole('switch', { name: 'Spotify' })
  await expect(spotify).toHaveAttribute('aria-checked', 'false')
  await expect(main.getByText('Demo data, not connected')).toHaveCount(2)
  await expect(main.getByLabel('Client ID')).toHaveCount(0)

  await spotify.click()
  await expect(spotify).toHaveAttribute('aria-checked', 'true')
  const uri = main.locator('code').filter({ hasText: '/api/mod-oauth/callback' })
  await expect(uri).toHaveText(/^http:\/\/[\w.]+:\d+\/api\/mod-oauth\/callback$/)
  const row = main.getByRole('listitem').filter({ hasText: 'Spotify' })
  await expect(row.getByText('needs auth', { exact: true })).toBeVisible()
  await expect(row.getByText('Client ID missing.')).toBeVisible()
  await expect(row.getByRole('button', { name: 'Copy redirect uri' })).toBeVisible()
  await expect(row.getByRole('button', { name: 'Sign in', exact: true })).toHaveCount(0)

  await main.getByLabel('Client ID').fill(CLIENT_ID)
  await main.getByRole('button', { name: 'Save' }).click()
  const connect = row.getByRole('button', { name: 'Sign in', exact: true })
  await expect(connect).toBeEnabled()
  await expect(row.getByText('Not signed in.')).toBeVisible()
  await expect(main.getByLabel('Client ID')).toHaveCount(0)
  await row.getByRole('button', { expanded: false }).click()
  await expect(main.getByLabel('Client ID')).toHaveAttribute('placeholder', 'Client ID saved')
  await expect(row).toContainText("A friend's app")
  await expect(row).toContainText('Seti never needs or accepts a client secret')
  await expect(row).toContainText('up to five other accounts')
  await expect(row.getByRole('button', { name: 'Copy redirect uri' })).toHaveCount(1)
  await expect(main.getByText(CLIENT_ID)).toHaveCount(0)

  const callback = (await uri.textContent()) ?? ''
  let asked: URL | null = null
  await page.route('https://accounts.spotify.com/authorize**', async (route) => {
    asked = new URL(route.request().url())
    const back = new URL(callback)
    back.searchParams.set('error', 'access_denied')
    back.searchParams.set('state', asked.searchParams.get('state') ?? '')
    await route.fulfill({ status: 302, headers: { location: back.href } })
  })
  await connect.click()
  await expect(page.getByRole('heading', { name: 'Sign-in not finished' })).toBeVisible()
  await expect(page.getByText('The sign-in was not approved (access_denied).')).toBeVisible()
  const params = (asked as URL | null)?.searchParams
  expect(params?.get('client_id')).toBe(CLIENT_ID)
  expect(params?.get('scope')).toBe('user-read-currently-playing')
  expect(params?.get('code_challenge_method')).toBe('S256')
  expect(params?.get('redirect_uri')).toBe(callback)
  expect(params?.has('client_secret')).toBe(false)
})

test('the card shows what plays with a moving bar, and a meeting on now outranks it', async ({ page, request }) => {
  await richStatusOn(request, false, true)
  await page.goto('/#home')
  await expect(card(page)).toContainText('Listening')
  await expect(card(page)).toContainText('Long Drive Home')
  await expect(card(page)).toContainText('The Placeholders')
  const bar = card(page).getByRole('progressbar', { name: 'Played' })
  const first = Number(await bar.getAttribute('aria-valuenow'))
  await expect.poll(async () => Number(await bar.getAttribute('aria-valuenow'))).toBeGreaterThan(first)

  await richStatusOn(request, true, true)
  await page.reload()
  await expect(card(page)).toContainText('In a meeting')
  await card(page)
    .getByRole('button', { name: /^In a meeting: Platform weekly/ })
    .click()
  const listening = page.getByRole('dialog').getByRole('region', { name: 'Listening' })
  await expect(listening).toContainText('Long Drive Home')
  await expect(listening.getByRole('progressbar', { name: 'Played' })).toBeVisible()
})

test('the card shows the cover and the time, and follows the song when it ends', async ({ page, request }) => {
  test.setTimeout(90_000)
  await richStatusOn(request, false, true)
  await page.goto('/#home')
  const status = card(page)
  await expect(status).toContainText('Long Drive Home')
  const cover = status.locator('img[data-slot="cover"]')
  await expect(cover).toHaveAttribute('src', /^data:image\/png;base64,/)
  const firstCover = (await cover.getAttribute('src')) ?? ''
  const time = status.locator('[data-slot="play-time"]')
  await expect(time).toHaveText(/^3:[2-4]\d \/ 3:45$/)
  const firstTime = (await time.textContent()) ?? ''
  await expect(time).not.toHaveText(firstTime)

  await expect(status).toContainText('Paper Lanterns', { timeout: 45_000 })
  await expect(time).toHaveText(/^0:0\d \/ 3:12$/)
  await expect(cover).toHaveAttribute('src', /^data:image\/png;base64,/)
  expect(await cover.getAttribute('src')).not.toBe(firstCover)
})

test('the collapsed rail names what plays in its tooltip', async ({ page, request }) => {
  await richStatusOn(request, false, true)
  await page.goto('/#home')
  await expect(card(page)).toContainText('Long Drive Home')
  await sidebar(page).getByRole('button', { name: 'Sidebar', exact: true }).click()
  const mark = card(page).getByRole('img', { name: 'Listening: Long Drive Home by The Placeholders' })
  await mark.hover()
  await expect(page.getByRole('tooltip')).toHaveText('Listening: Long Drive Home by The Placeholders')
  await sidebar(page).getByRole('button', { name: 'Sidebar', exact: true }).click()
})

test('what plays and the Spotify sign-in answer you alone: the EA gets 403', async ({ request }) => {
  await richStatusOn(request, false, true)
  const listening = await request.get('/api/mods/rich-status/listening', { headers: EA_HEADERS })
  expect(listening.status()).toBe(403)
  expect(await listening.text()).not.toContain('Long Drive Home')
  const cover = await request.get('/api/mods/rich-status/cover?id=a-1', { headers: EA_HEADERS })
  expect(cover.status()).toBe(403)
  for (const [method, path, data] of [
    ['GET', '/api/mod-oauth/rich-status/spotify', undefined],
    ['PUT', '/api/mod-oauth/rich-status/spotify/client', { client_id: CLIENT_ID }],
    ['POST', '/api/mod-oauth/rich-status/spotify/sign-in', {}],
    ['DELETE', '/api/mod-oauth/rich-status/spotify/sign-in', undefined],
  ] as const) {
    const refused = await request.fetch(path, { method, headers: EA_HEADERS, data })
    expect(refused.status(), `${method} ${path}`).toBe(403)
  }
  expect((await request.get('/api/mods/rich-status/listening')).status()).toBe(200)
})
