import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures.js'
import { sidebar } from './support/frame.js'
import { midMorningZone, resetRichStatus, richStatusOn } from './support/mods.js'

const card = (page: Page) => sidebar(page).locator('[data-slot="sidebar-card"][aria-label="Your status"]')

test.use({ timezoneId: midMorningZone(), ownSeti: 'I left marks last until the meeting ends' })

test.afterEach(async ({ request }) => {
  await resetRichStatus(request)
})

test('a meeting you have not answered shows quietly as on your calendar, with Join, and a declined one never', async ({
  page,
  request,
}) => {
  await richStatusOn(request, true)
  await page.goto('/#home')
  await expect(card(page)).toContainText('In a meeting')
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
  await expect(card(page)).not.toContainText('In a meeting')
  await expect(card(page).getByRole('link', { name: 'Join' })).toHaveAttribute(
    'href',
    'https://teams.microsoft.com/l/meetup-join/all-hands',
  )
  const height = (await card(page).boundingBox())?.height ?? 0
  expect(height).toBeLessThanOrEqual(60)
  await sidebar(page).getByRole('button', { name: 'Sidebar', exact: true }).click()
  await expect(card(page).getByRole('img', { name: 'On your calendar now: All-hands' })).toBeVisible()
  await sidebar(page).getByRole('button', { name: 'Sidebar', exact: true }).click()
  await expect(card(page)).not.toContainText('Vendor sync')
})
