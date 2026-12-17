import { expect, test } from './support/fixtures.js'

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
