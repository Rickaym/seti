import { expect, test } from './support/fixtures.js'
import { midMorningZone, resetRichStatus, richStatusOn } from './support/mods.js'
import { expectFitsPhone, expectSwitchTarget, expectTouchTarget } from './support/phone-layout.js'

test.use({ timezoneId: midMorningZone() })

test.afterEach(async ({ request }) => {
  await resetRichStatus(request)
})

test('Today on a phone shows what plays beside the meeting on now', async ({ page, request }) => {
  await richStatusOn(request, true, true)
  await page.goto('/#rich-status.today')
  const main = page.getByRole('main')
  await expect(main.getByText('In a meeting: Platform weekly')).toBeVisible()
  const listening = main.getByRole('region', { name: 'Listening' })
  await expect(listening).toContainText('Long Drive Home')
  await expect(listening).toContainText('The Placeholders')
  await expect(listening.getByRole('progressbar', { name: 'Played' })).toBeVisible()
  await expectFitsPhone(page, 'Today with music')
})

test('Today on a phone shows the cover and the time, and follows the song when it ends', async ({ page, request }) => {
  test.setTimeout(90_000)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await richStatusOn(request, false, true)
  await page.goto('/#rich-status.today')
  const listening = page.getByRole('main').getByRole('region', { name: 'Listening' })
  await expect(listening).toContainText('Long Drive Home')
  const cover = listening.locator('img[data-slot="cover"]')
  await expect(cover).toHaveAttribute('src', /^data:image\/png;base64,/)
  const time = listening.locator('[data-slot="play-time"]')
  await expect(time).toHaveText(/^3:[2-4]\d \/ 3:45$/)
  const fill = listening.getByRole('progressbar', { name: 'Played' }).locator('div')
  expect(await fill.evaluate((bar) => getComputedStyle(bar).transitionProperty)).toBe('none')
  await expectFitsPhone(page, 'Today with a cover')

  await expect(listening).toContainText('Paper Lanterns', { timeout: 45_000 })
  await expect(time).toHaveText(/^0:0\d \/ 3:12$/)
  await expect(cover).toHaveAttribute('src', /^data:image\/png;base64,/)
})

test('the Spotify setup works on a phone with touch-sized controls', async ({ page, request }) => {
  await richStatusOn(request, false)
  await page.goto('/#settings/rich-status.settings')
  const main = page.getByRole('main')
  const spotify = main.getByRole('switch', { name: 'Spotify' })
  await expectSwitchTarget(spotify, 'Spotify switch')
  await spotify.click()
  const field = main.getByLabel('Client ID')
  await expectTouchTarget(field, 'Client ID field')
  await field.fill('e2e-spotify-client-0002')
  const save = main.getByRole('button', { name: 'Save' })
  await expectTouchTarget(save, 'Save')
  await save.click()
  await expectTouchTarget(main.getByRole('button', { name: 'Sign in', exact: true }), 'Sign in')
  await main.getByRole('listitem').filter({ hasText: 'Spotify' }).getByRole('button', { expanded: false }).click()
  await expect(main.getByLabel('Client ID')).toHaveAttribute('placeholder', 'Client ID saved')
  await expectTouchTarget(main.getByRole('button', { name: 'Copy redirect uri' }), 'Copy redirect URI')
  await expect(main.locator('code').filter({ hasText: '/api/mod-oauth/callback' })).toBeVisible()
  await expectFitsPhone(page, 'Spotify setup')
})
