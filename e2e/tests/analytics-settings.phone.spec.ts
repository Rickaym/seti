import { expect, test } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { hidePage, recordedEvents } from './support/usage-events.js'

test.afterEach(async ({ request }) => {
  expect((await request.put('/api/analytics', { data: { recording: false } })).ok()).toBe(true)
})

test('Analytics fits a phone, and its writes and screen reports name the phone as their surface', async ({
  page,
  request,
}) => {
  await page.goto('/#settings/analytics')
  await expect(page.getByRole('heading', { name: 'Analytics', level: 2 })).toBeVisible()
  await expectFitsPhone(page, 'Analytics')

  const record = page.getByRole('switch', { name: 'Record usage' })
  const sent = page.waitForRequest((req) => req.url().endsWith('/api/analytics') && req.method() === 'PUT')
  await record.tap()
  expect((await sent).headers()['x-seti-surface']).toBe('phone')
  await expect(record).toBeChecked()

  await page.goto('/#agents')
  await hidePage(page)
  expect(await recordedEvents(request)).toContainEqual(
    expect.objectContaining({
      event: 'screen_viewed',
      properties: expect.objectContaining({ screen: 'agents', surface: 'phone' }),
    }),
  )
})

test('on a phone a palette pick is kept with the phone as its surface, never the query', async ({ page, request }) => {
  expect((await request.put('/api/analytics', { data: { recording: true } })).ok()).toBe(true)
  await page.goto('/#home')
  await page.keyboard.press('Control+k')
  const palette = page.getByRole('dialog', { name: 'Search Seti' })
  await palette.getByRole('combobox').fill('Shari')
  await palette
    .getByRole('option', { name: /Sharing/ })
    .first()
    .tap()
  await expect(page).toHaveURL(/#settings\/sharing$/)
  await hidePage(page)
  const events = await recordedEvents(request)
  expect(events).toContainEqual(
    expect.objectContaining({
      event: 'palette_used',
      properties: expect.objectContaining({ target: 'settings', surface: 'phone' }),
    }),
  )
  expect(JSON.stringify(events)).not.toContain('Shari')
})
