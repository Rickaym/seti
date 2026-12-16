import type { Locator, Page } from '@playwright/test'
import { EA_HEADERS } from './support/env.js'
import { expect, test } from './support/fixtures.js'
import { eaRow, sidebar } from './support/frame.js'
import { midMorningZone, resetRichStatus, richStatusOn, wisprFails } from './support/mods.js'

const card = (page: Page) => sidebar(page).locator('[data-slot="sidebar-card"][aria-label="Your status"]')

async function box(locator: Locator) {
  await expect(locator).toBeVisible()
  return (await locator.boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 }
}

const day = () => {
  const from = Date.now() - 12 * 3_600_000
  return `from=${new Date(from).toISOString()}&to=${new Date(from + 24 * 3_600_000).toISOString()}`
}

test.use({ timezoneId: midMorningZone() })

test.afterEach(async ({ request }) => {
  await resetRichStatus(request)
})

test('with no source the sidebar shows no card, and its settings say demo data stands in', async ({
  page,
  request,
}) => {
  await richStatusOn(request, false)
  await page.goto('/#settings/rich-status.settings')
  const main = page.getByRole('main')
  await expect(main.getByRole('heading', { name: 'Rich status' })).toBeVisible()
  const source = main.getByRole('switch', { name: 'Wispr Flow' })
  await expect(source).toHaveAttribute('aria-checked', 'false')
  await expect(main.getByText('Demo data, not connected', { exact: true })).toHaveCount(2)
  await expect(main.getByRole('switch', { name: 'Demo calendar' })).toHaveCount(0)
  await expect(main.getByText('Arrives in a later version')).toBeVisible()
  await expect(main.getByText(/Nothing about your day or your music is shared with agents or the EA/)).toBeVisible()
  await expect(card(page)).toHaveCount(1)
  await expect(card(page)).toBeHidden()

  await source.click()
  await expect(source).toHaveAttribute('aria-checked', 'true')
  await expect(main.getByText('Demo data', { exact: true })).toHaveCount(1)
  await expect(card(page)).toContainText('In a meeting')
})

test('the Wispr Flow row says why it cannot be read and what to do next', async ({ page, request }) => {
  await richStatusOn(request, true)
  const main = page.getByRole('main')
  for (const error of [
    'Wispr Flow is not added in Settings, MCP servers',
    'Sign in to Wispr Flow in Settings, MCP servers',
    "Wispr Flow's calendar tools are not marked read-only",
    'Wispr Flow did not answer in time; Seti tries again in a few minutes',
  ]) {
    await page.unrouteAll()
    await wisprFails(page, error)
    await page.goto('/#settings/rich-status.settings')
    await page.reload()
    await expect(main.getByText(error, { exact: true })).toBeVisible()
    await expect(main.getByRole('switch', { name: 'Wispr Flow' })).toHaveAttribute('aria-checked', 'true')
  }
})

test('the card shows the meeting on now above the EA row, and opens your day with its Join link', async ({
  page,
  request,
}) => {
  await richStatusOn(request, true)
  await page.goto('/#home')
  await expect(card(page)).toContainText('In a meeting')
  await expect(card(page)).toContainText('Platform weekly')
  await expect(card(page)).toContainText(/In a meeting \u00b7 ends in 1[12] min/)
  await expect(card(page)).not.toContainText('Google Meet')
  const people = card(page).getByRole('button', { name: 'Google Meet; 5 people: AK, BL, CM, DN and 1 more' })
  await expect(people).toBeVisible()
  await expect(people).toContainText('AB+3')
  await people.hover()
  await expect(page.getByRole('tooltip')).toHaveText('Google Meet; 5 people: AK, BL, CM, DN and 1 more')
  const shown = await box(card(page))
  expect(shown.height).toBeLessThanOrEqual(60)
  expect(shown.y + shown.height).toBeLessThanOrEqual((await box(eaRow(page))).y)

  await card(page)
    .getByRole('button', { name: /^In a meeting: Platform weekly/ })
    .click()
  const panel = page.getByRole('dialog')
  const agenda = panel.getByRole('region', { name: "Today's agenda" })
  await expect(agenda.getByRole('listitem').filter({ hasText: 'Design review' })).toHaveCount(1)
  await expect(agenda.getByRole('listitem').filter({ hasText: 'Platform weekly' })).toHaveAttribute(
    'aria-current',
    'true',
  )
  const join = agenda.getByRole('link', { name: 'Join' })
  await expect(join).toHaveAttribute('href', 'https://zoom.us/j/1234567890')
  await expect(join).toHaveAttribute('target', '_blank')
  await expect(panel.getByRole('region', { name: 'Now' }).getByRole('link', { name: 'Open' })).toHaveAttribute(
    'href',
    'https://meet.google.com/abc-defg-hij',
  )
  await expect(panel.getByText('Wispr Flow: Demo data')).toBeVisible()
  await expect(panel.getByText('Agents and the EA see nothing about your day or what you listen to.')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
})

test('the collapsed rail shows the card as one icon, with the kicker and title as its tooltip', async ({
  page,
  request,
}) => {
  await richStatusOn(request, true)
  await page.goto('/#home')
  await expect(card(page)).toContainText('Platform weekly')
  await sidebar(page).getByRole('button', { name: 'Sidebar', exact: true }).click()
  await expect(sidebar(page)).toHaveAttribute('data-shape', 'rail')
  const mark = card(page).getByRole('img', { name: 'In a meeting: Platform weekly' })
  const at = await box(mark)
  expect(at.width).toBeLessThanOrEqual(32)
  expect(at.height).toBeLessThanOrEqual(32)
  await mark.hover()
  await expect(page.getByRole('tooltip')).toHaveText('In a meeting: Platform weekly')
  await sidebar(page).getByRole('button', { name: 'Sidebar', exact: true }).click()
})

test('your day answers you alone: the EA gets 403 from every route', async ({ request }) => {
  await richStatusOn(request, true)
  for (const path of [`presence?${day()}`, 'sources']) {
    const refused = await request.get(`/api/mods/rich-status/${path}`, { headers: EA_HEADERS })
    expect(refused.status(), path).toBe(403)
    expect(await refused.text()).not.toContain('Platform weekly')
  }
  const left = await request.post('/api/mods/rich-status/left', { headers: EA_HEADERS, data: { id: 'wispr:weekly' } })
  expect(left.status()).toBe(403)
  const turnOff = await request.patch('/api/mods/rich-status', { headers: EA_HEADERS, data: { enabled: false } })
  expect(turnOff.status()).toBe(403)
  expect((await request.get(`/api/mods/rich-status/presence?${day()}`)).status()).toBe(200)
})
