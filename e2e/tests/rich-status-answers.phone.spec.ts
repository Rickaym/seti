import { expect, test } from './support/fixtures.js'
import { midMorningZone, resetRichStatus, richStatusOn } from './support/mods.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'

test.use({ timezoneId: midMorningZone(), ownSeti: 'I left marks last until the meeting ends' })

test.afterEach(async ({ request }) => {
  await resetRichStatus(request)
})

test('Today on a phone keeps its people row, and shows an unanswered meeting quietly after I left', async ({
  page,
  request,
}) => {
  await richStatusOn(request, true)
  await page.goto('/#rich-status.today')
  const main = page.getByRole('main')
  const now = main.getByRole('region', { name: 'Now' })
  await expect(now.getByRole('img', { name: '5 people' })).toBeVisible()
  await expect(main.getByRole('listitem').filter({ hasText: 'Vendor sync' })).toContainText('Declined')
  await now.getByRole('button', { name: 'I left' }).click()

  await expect(main.getByText('On your calendar now: All-hands')).toBeVisible()
  const open = now.getByRole('link', { name: 'Open in Teams' })
  await expect(open).toHaveAttribute('href', 'https://teams.microsoft.com/l/meetup-join/all-hands')
  await expectTouchTarget(open, 'Open in Teams')
  await expectTouchTarget(now.getByRole('button', { name: 'I left' }), 'I left')
  await expectFitsPhone(page, 'Today with an unanswered meeting')
})
