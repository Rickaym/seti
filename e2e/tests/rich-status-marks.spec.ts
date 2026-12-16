import type { Locator, Page } from '@playwright/test'
import { expect, test } from './support/fixtures.js'
import { sidebar } from './support/frame.js'
import { midMorningZone, resetRichStatus, richStatusOn } from './support/mods.js'

const card = (page: Page) => sidebar(page).locator('[data-slot="sidebar-card"][aria-label="Your status"]')

const row = (agenda: Locator, title: string) => agenda.getByRole('listitem').filter({ hasText: title })

async function size(locator: Locator) {
  const box = await locator.boundingBox()
  return { width: Math.round(box?.width ?? 0), height: Math.round(box?.height ?? 0) }
}

test.use({ timezoneId: midMorningZone() })

test.afterEach(async ({ request }) => {
  await resetRichStatus(request)
})

test('a meeting tile shows the mark of the service its link opens, and a plain icon for any other', async ({
  page,
  request,
}) => {
  await richStatusOn(request, true)
  await page.goto('/#home')
  const tile = card(page).getByRole('button', { name: /^Google Meet; 5 people/ })
  await expect(tile.locator('svg[data-service-icon="googlemeet"]')).toHaveAttribute('fill', 'currentColor')
  expect(await size(tile.locator('span').first())).toEqual({ width: 40, height: 40 })
  expect(await size(tile.locator('svg[data-service-icon="googlemeet"]'))).toEqual({ width: 16, height: 16 })

  await card(page)
    .getByRole('button', { name: /^In a meeting: Platform weekly/ })
    .click()
  const panel = page.getByRole('dialog')
  const agenda = panel.getByRole('region', { name: "Today's agenda" })
  await expect(panel.getByRole('region', { name: 'Now' }).getByRole('img', { name: 'Google Meet' })).toBeVisible()
  await expect(row(agenda, 'Platform weekly').getByRole('img', { name: 'Google Meet' })).toBeVisible()
  const zoom = row(agenda, 'Design review').getByRole('img', { name: 'Zoom' })
  await expect(zoom.locator('svg[data-service-icon="zoom"]')).toBeVisible()
  const teams = row(agenda, 'All-hands').getByRole('img', { name: 'Microsoft Teams' })
  await expect(teams).toHaveText('T')
  await expect(teams.locator('svg')).toHaveCount(0)
  await expect(row(agenda, 'Vendor sync').getByRole('img', { name: 'Webex' })).toBeVisible()
  await expect(row(agenda, 'Sprint retro').locator('[data-call-service]')).toHaveCount(0)
  await expect(row(agenda, 'Supplier call').locator('[data-call-service]')).toHaveCount(0)
  for (const title of ['Design review', 'All-hands', 'Sprint retro']) {
    expect(await size(row(agenda, title).locator('span.size-7').first()), title).toEqual({ width: 28, height: 28 })
  }

  await teams.hover()
  await expect(page.getByRole('tooltip')).toHaveText('Microsoft Teams')
})
