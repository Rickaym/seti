import { expect, test } from './support/fixtures.js'
import { midMorningZone, resetRichStatus, richStatusOn } from './support/mods.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'

test.use({ timezoneId: midMorningZone(), ownSeti: 'I left marks last until the meeting ends' })

test.afterEach(async ({ request }) => {
  await resetRichStatus(request)
})

test('on a phone you pick which name is you on the sources page, and Today follows your answers', async ({
  page,
  request,
}) => {
  await richStatusOn(request, true)
  await page.goto('/#settings/rich-status.settings')
  const main = page.getByRole('main')
  const row = main.getByRole('listitem').filter({ has: page.getByText('You', { exact: true }) })
  const pick = row.getByRole('button', { name: 'Pick', exact: true })
  await expectTouchTarget(pick, 'Pick')
  await pick.click()
  const self = row.getByRole('list', { name: 'Names on your meetings' }).getByRole('button', { name: 'Avery Kim' })
  await expectTouchTarget(self, 'a name to pick')
  await expectTouchTarget(row.getByRole('button', { name: 'None of these' }), 'None of these')
  await expectFitsPhone(page, 'Rich status settings picking a name')
  await self.click()
  await expect(row).toContainText('Avery Kim')
  await expectTouchTarget(row.getByRole('button', { name: 'Clear which one is you' }), 'Clear')
  await expectFitsPhone(page, 'Rich status settings with a pick')

  await page.goto('/#rich-status.today')
  const now = main.getByRole('region', { name: 'Now' })
  await expect(main.getByRole('listitem').filter({ hasText: 'Vendor sync' })).toContainText('Declined')
  await now.getByRole('button', { name: 'I left' }).click()
  await expect(main.getByText('On your calendar now: All-hands')).toBeVisible()
  const open = now.getByRole('link', { name: 'Open in Teams' })
  await expect(open).toHaveAttribute('href', 'https://teams.microsoft.com/l/meetup-join/all-hands')
  await expectTouchTarget(open, 'Open in Teams')
  await expectFitsPhone(page, 'Today with an unanswered meeting')
})
