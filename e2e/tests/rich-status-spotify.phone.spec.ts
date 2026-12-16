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
