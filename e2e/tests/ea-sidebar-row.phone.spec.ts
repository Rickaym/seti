import type { EaHealth } from '@seti/shared'
import { openReadyEa } from './support/calm-ea.js'
import { expect, test } from './support/fixtures.js'
import { appHeader, menu, menuButton } from './support/frame.js'
import { expectTouchTarget } from './support/phone-layout.js'

test.use({ permissions: ['microphone'] })

test.beforeEach(async ({ request }) => {
  expect((await request.delete('/api/ea/history')).ok()).toBe(true)
})

test('on a phone there is no EA row, a live call stays one mark at the strip end, and More says it', async ({
  page,
}) => {
  await openReadyEa(page)
  await page.getByRole('main').getByRole('button', { name: 'Call', exact: true }).tap()
  await expect(page.getByTestId('ea-call-status')).toHaveText('Listening')
  await page.goto('/#home')
  await expect(page.locator('[data-slot="ea-row"]')).toHaveCount(0)
  await expect(page.locator('[data-slot="ea-chip"]')).toHaveCount(0)
  const mark = appHeader(page).getByRole('button', { name: 'EA call controls' })
  await expectTouchTarget(mark)
  await expect(appHeader(page).getByTestId('ea-bar-caption')).toHaveCount(0)
  await menuButton(page).tap()
  await expect(menu(page).getByRole('button', { name: /^EA/ }).first()).toContainText('Listening')
  await page.goto('/#ea')
  await page.getByRole('main').getByRole('region', { name: 'Live call' }).getByRole('button', { name: 'Hang up' }).tap()
  await expect(mark).toBeHidden()
})

test("on a phone, More's row of an EA that is not set up is one row, and its tap opens the fix", async ({ page }) => {
  const missing: EaHealth = { ok: true, configured: false, missing: ['OPENAI_API_KEY'], model: '', turn: true }
  await page.route('**/api/ea/health', async (route) => route.fulfill({ json: missing }))
  await page.goto('/#home')
  await menuButton(page).tap()
  const row = menu(page).getByRole('button', { name: /^EA/ }).first()
  await expect(row).toContainText('Setup')
  const shortcuts = menu(page).getByRole('button', { name: 'Shortcuts', exact: true })
  expect((await row.boundingBox())?.height).toBe((await shortcuts.boundingBox())?.height)
  await row.tap()
  await expect(page).toHaveURL(/#settings\/ea$/)
  await expect(page.getByRole('main').getByRole('region', { name: 'EA setup' })).toBeVisible()
})
