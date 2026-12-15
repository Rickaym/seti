import { expect, test } from './support/fixtures.js'
import { menu, menuButton } from './support/frame.js'
import { midMorningZone, resetRichStatus, richStatusOn, wisprFails } from './support/mods.js'
import { expectFitsPhone, expectSwitchTarget, expectTouchTarget } from './support/phone-layout.js'

test.use({ timezoneId: midMorningZone() })

test.afterEach(async ({ request }) => {
  await resetRichStatus(request)
})

test('a phone mounts no card and shows your day as Today under More', async ({ page, request }) => {
  await richStatusOn(request, true)
  await page.goto('/#home')
  await expect(page.locator('[data-slot="sidebar-card"]')).toHaveCount(0)
  await menuButton(page).click()
  await menu(page)
    .getByRole('navigation', { name: 'Tools' })
    .getByRole('button', { name: 'Today', exact: true })
    .click()

  const main = page.getByRole('main')
  await expect(main.getByRole('heading', { name: 'Today' })).toBeVisible()
  await expect(main.getByText('In a meeting: Platform weekly')).toBeVisible()
  const open = main.getByRole('region', { name: 'Now' }).getByRole('link', { name: 'Open in Meet' })
  await expect(open).toHaveAttribute('href', 'https://meet.google.com/abc-defg-hij')
  await expectTouchTarget(open, 'Open in Meet')
  const nowBox = await main.getByRole('region', { name: 'Now' }).boundingBox()
  expect((await open.boundingBox())?.width ?? 0).toBeGreaterThan((nowBox?.width ?? 0) * 0.8)
  await expectTouchTarget(main.getByRole('button', { name: 'I left' }), 'I left')

  const agenda = main.getByRole('region', { name: "Today's agenda" })
  await expect(agenda.getByRole('listitem').filter({ hasText: 'Platform weekly' })).toHaveCount(1)
  const join = agenda.getByRole('link', { name: 'Join' })
  await expect(join).toHaveAttribute('href', 'https://meet.google.com/xyz-abcd-efg')
  await expectTouchTarget(join, 'Join')
  await expect(agenda.getByText('Wispr Flow: Demo data')).toBeVisible()
  await expectTouchTarget(main.getByRole('link', { name: 'Settings' }), 'Settings link')
  await expectFitsPhone(page, 'Today')
})

test('Today says Not connected while no source is on', async ({ page, request }) => {
  await richStatusOn(request, false)
  await page.goto('/#rich-status.today')
  const main = page.getByRole('main')
  await expect(main.getByText('Not connected', { exact: true })).toBeVisible()
  await expect(main.getByText(/No calendar is on. Turn on Wispr Flow/)).toBeVisible()
  await page.goto('/#settings/rich-status.settings')
  await expectSwitchTarget(main.getByRole('switch', { name: 'Sidebar card' }), 'Sidebar card switch')
  await expectFitsPhone(page, 'Rich status settings')
})

test('on a phone the Wispr Flow row says why it cannot be read, within the screen', async ({ page, request }) => {
  await richStatusOn(request, true)
  const error = 'Wispr Flow did not answer in time; Seti tries again in a few minutes'
  await wisprFails(page, error)
  await page.goto('/#settings/rich-status.settings')
  const main = page.getByRole('main')
  await expect(main.getByText(error, { exact: true })).toBeVisible()
  await expectSwitchTarget(main.getByRole('switch', { name: 'Wispr Flow' }), 'Wispr Flow switch')
  await expectFitsPhone(page, 'Rich status settings with a failing source')
})
