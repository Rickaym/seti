import { expect, test } from './support/fixtures.js'
import { hidePage, recordedEvents } from './support/usage-events.js'

const CALL_END = { reason: 'hang-up', auto: false, hidden: false, duration_s: 30, hidden_s: null }

test.afterEach(async ({ request }) => {
  expect((await request.put('/api/analytics', { data: { recording: false } })).ok()).toBe(true)
  expect((await request.delete('/api/analytics/events')).ok()).toBe(true)
})

test('usage recording starts off, records named events once on, and shows them as kept', async ({ page, request }) => {
  await page.goto('/#settings/analytics')
  const record = page.getByRole('switch', { name: 'Record usage' })
  await expect(record).not.toBeChecked()
  await expect(page.getByText('0 events kept on this install')).toBeVisible()

  const sent = page.waitForRequest((req) => req.url().endsWith('/api/analytics') && req.method() === 'PUT')
  await record.click()
  expect((await sent).headers()['x-seti-surface']).toBe('desktop')
  await expect(record).toBeChecked()

  expect((await request.put('/api/ea/call-end', { data: CALL_END })).ok()).toBe(true)
  await page.reload()
  const recent = page.getByTestId('analytics-recent')
  await expect(recent).toContainText('"event":"ea_call_ended"')
  await expect(recent).toContainText('"ended":"hang-up"')

  await page.getByRole('button', { name: 'Delete' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(recent).toHaveCount(0)
  await expect(page.getByText('0 events kept on this install')).toBeVisible()
})

test('while recording, the client reports opening Seti and each screen, by section alone', async ({
  page,
  request,
}) => {
  expect((await request.put('/api/analytics', { data: { recording: true } })).ok()).toBe(true)
  await page.goto('/#settings/analytics')
  await expect(page.getByRole('switch', { name: 'Record usage' })).toBeChecked()
  await page.goto('/#home')
  await hidePage(page)
  const events = await recordedEvents(request)
  expect(events).toContainEqual(
    expect.objectContaining({
      event: 'screen_viewed',
      properties: expect.objectContaining({ screen: 'home', surface: 'desktop', actor: 'user' }),
    }),
  )
  expect(events).toContainEqual(
    expect.objectContaining({
      event: 'screen_viewed',
      properties: expect.objectContaining({ screen: 'settings', settings_page: 'analytics' }),
    }),
  )
  expect(events).toContainEqual(
    expect.objectContaining({ event: 'app_opened', properties: expect.objectContaining({ client: 'browser' }) }),
  )
  expect(JSON.stringify(events)).not.toContain('#')
})

test('a pick in the palette is kept by its kind and query length band, never the query', async ({ page, request }) => {
  expect((await request.put('/api/analytics', { data: { recording: true } })).ok()).toBe(true)
  await page.goto('/#home')
  await page.keyboard.press('Control+k')
  const palette = page.getByRole('dialog', { name: 'Search Seti' })
  await palette.getByRole('combobox').fill('Shari')
  await palette
    .getByRole('option', { name: /Sharing/ })
    .first()
    .click()
  await expect(page).toHaveURL(/#settings\/sharing$/)
  await hidePage(page)
  const events = await recordedEvents(request)
  expect(events).toContainEqual(
    expect.objectContaining({
      event: 'palette_used',
      properties: expect.objectContaining({ mode: 'places', target: 'settings', query: '3-5', surface: 'desktop' }),
    }),
  )
  expect(JSON.stringify(events)).not.toContain('Shari')
})
