import { expect, test } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'

test.afterEach(async ({ request }) => {
  expect((await request.put('/api/analytics', { data: { recording: false } })).ok()).toBe(true)
})

test('Analytics fits a phone, and its writes name the phone as their surface', async ({ page }) => {
  await page.goto('/#settings/analytics')
  await expect(page.getByRole('heading', { name: 'Analytics', level: 2 })).toBeVisible()
  await expectFitsPhone(page, 'Analytics')

  const record = page.getByRole('switch', { name: 'Record usage' })
  const sent = page.waitForRequest((req) => req.url().endsWith('/api/analytics') && req.method() === 'PUT')
  await record.tap()
  expect((await sent).headers()['x-seti-surface']).toBe('phone')
  await expect(record).toBeChecked()
})
