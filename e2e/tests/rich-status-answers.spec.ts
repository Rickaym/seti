import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures.js'
import { sidebar } from './support/frame.js'
import { midMorningZone, resetRichStatus, richStatusOn } from './support/mods.js'

const card = (page: Page) => sidebar(page).locator('[data-slot="sidebar-card"][aria-label="Your status"]')
const youRow = (page: Page) =>
  page
    .getByRole('main')
    .getByRole('listitem')
    .filter({ has: page.getByText('You', { exact: true }) })

test.use({ timezoneId: midMorningZone(), ownSeti: 'I left marks last until the meeting ends' })

test.afterEach(async ({ request }) => {
  await resetRichStatus(request)
})

test('you pick which name is you once on the sources page, and the card follows your own answers', async ({
  page,
  request,
}) => {
  await richStatusOn(request, true)
  await page.goto('/#settings/rich-status.settings')
  const row = youRow(page)
  await expect(row).toContainText('Not picked')
  await row.getByRole('button', { name: 'Pick', exact: true }).click()
  const names = row.getByRole('list', { name: 'Names on your meetings' })
  await expect(names.getByRole('button').first()).toHaveText('Avery Kim')
  await names.getByRole('button', { name: 'Avery Kim' }).click()
  await expect(names).toHaveCount(0)
  await expect(row).toContainText('Avery Kim')
  await expect(row.getByRole('button', { name: 'Clear which one is you' })).toBeVisible()

  await page.goto('/#home')
  await card(page)
    .getByRole('button', { name: /^In a meeting: Platform weekly/ })
    .click()
  const panel = page.getByRole('dialog')
  const agenda = panel.getByRole('region', { name: "Today's agenda" })
  await expect(agenda.getByRole('listitem').filter({ hasText: 'All-hands' })).toContainText('Not answered')
  await expect(agenda.getByRole('listitem').filter({ hasText: 'Vendor sync' })).toContainText('Declined')
  await panel.getByRole('region', { name: 'Now' }).getByRole('button', { name: 'I left' }).click()
  await page.keyboard.press('Escape')

  await expect(card(page)).toContainText('On your calendar now')
  await expect(card(page)).toContainText('All-hands')
  await expect(card(page).getByRole('link', { name: 'Join' })).toHaveAttribute(
    'href',
    'https://teams.microsoft.com/l/meetup-join/all-hands',
  )
  expect((await card(page).boundingBox())?.height ?? 0).toBeLessThanOrEqual(60)
})

test('the pick changes and clears from the same row, and None of these leaves every meeting counted', async ({
  page,
  request,
}) => {
  await richStatusOn(request, true)
  await page.goto('/#settings/rich-status.settings')
  const row = youRow(page)
  const names = row.getByRole('list', { name: 'Names on your meetings' })
  await row.getByRole('button', { name: 'Pick', exact: true }).click()
  await names.getByRole('button', { name: 'Avery Kim' }).click()
  await row.getByRole('button', { expanded: false }).click()
  await expect(names.getByRole('button', { name: 'Avery Kim' }).getByLabel('Picked')).toBeVisible()
  await names.getByRole('button', { name: 'Blake Lee' }).click()
  await expect(row).toContainText('Blake Lee')

  await row.getByRole('button', { name: 'Clear which one is you' }).click()
  await expect(row).toContainText('Not picked')
  await row.getByRole('button', { name: 'Pick', exact: true }).click()
  await row.getByRole('button', { name: 'None of these' }).click()
  await expect(row).toContainText('None of the names')
  await page.goto('/#home')
  await expect(card(page)).toContainText('In a meeting')
})
