import { expect, test } from './support/fixtures.js'
import { midMorningZone, resetRichStatus, richStatusOn } from './support/mods.js'
import { expectFitsPhone } from './support/phone-layout.js'

test.use({ timezoneId: midMorningZone() })

test.afterEach(async ({ request }) => {
  await resetRichStatus(request)
})

test('on a phone Today shows each meeting with the mark of its service, within the screen', async ({
  page,
  request,
}) => {
  await richStatusOn(request, true)
  await page.goto('/#rich-status.today')
  const main = page.getByRole('main')
  const now = main.getByRole('region', { name: 'Now' })
  await expect(now.getByRole('img', { name: 'Google Meet' }).locator('svg')).toHaveAttribute('fill', 'currentColor')
  const agenda = main.getByRole('region', { name: "Today's agenda" })
  for (const [title, service] of [
    ['Platform weekly', 'Google Meet'],
    ['Design review', 'Zoom'],
    ['All-hands', 'Microsoft Teams'],
    ['Vendor sync', 'Webex'],
  ] as const) {
    const item = agenda.getByRole('listitem').filter({ hasText: title })
    await expect(item.getByRole('img', { name: service }), title).toBeVisible()
    const box = await item.locator('span.size-7').first().boundingBox()
    expect(Math.round(box?.width ?? 0), title).toBe(28)
  }
  await expect(
    agenda.getByRole('listitem').filter({ hasText: 'Sprint retro' }).locator('[data-call-service]'),
  ).toHaveCount(0)
  await expectFitsPhone(page, 'Today with service marks')
})
