import type { Page } from '@playwright/test'
import { feedTheCall, openReadyEa } from './support/calm-ea.js'
import { tokenColour } from './support/calm-layout.js'
import { expect, test } from './support/fixtures.js'
import { eaItem, fromMore, startLayout } from './support/frame.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'

test.use({ permissions: ['microphone'] })

const main = (page: Page) => page.getByRole('main')
const card = (page: Page) => main(page).getByRole('region', { name: 'Live call' })

test.beforeEach(async ({ request }) => {
  expect((await request.delete('/api/ea/history')).ok()).toBe(true)
})

test('with the Calm layout off the phone EA page keeps its classic reply box', async ({ page }) => {
  await openReadyEa(page)
  await expect(main(page).getByRole('heading', { name: 'EA', level: 1 })).toHaveClass(/sr-only/)
  await expect(main(page).getByTestId('message-box')).toHaveCount(0)
  await expect(main(page).getByRole('button', { name: 'Call', exact: true })).toBeVisible()
})

test('the Calm EA page on a phone fits, with Call and the settings in reach', async ({ page }) => {
  await startLayout(page.context(), 'calm')
  await openReadyEa(page)
  await expect(main(page).getByRole('heading', { name: 'EA', level: 1 })).toBeVisible()
  const call = main(page).getByRole('button', { name: 'Call', exact: true })
  await expectTouchTarget(call)
  await expectTouchTarget(main(page).getByRole('button', { name: 'EA settings' }))
  await expectTouchTarget(main(page).getByTestId('message-box').getByRole('button', { name: 'Send' }))
  await expectFitsPhone(page, 'the Calm EA page')
  await call.tap()
  await expect(card(page).getByTestId('ea-call-status')).toHaveText('Listening')
  await feedTheCall(page)
  await expect(card(page).locator('[data-kind="action"]')).toContainText('list_agents')
  const hangUp = card(page).getByRole('button', { name: 'Hang up' })
  await expectTouchTarget(hangUp)
  await expectTouchTarget(card(page).getByRole('button', { name: 'Mute', exact: true }))
  await expect(hangUp).toHaveCSS('background-color', await tokenColour(page, '--destructive'))
  await expectFitsPhone(page, 'the Calm call card')
  await expect(eaItem(page).getByTestId('ea-bar-status')).toHaveText('Listening')
  await hangUp.tap()
  await expect(card(page)).toHaveCount(0)
})

test('away from the EA page a Calm call shows in the phone strip without a frame of its own', async ({ page }) => {
  await startLayout(page.context(), 'calm')
  await openReadyEa(page)
  await main(page).getByRole('button', { name: 'Call', exact: true }).tap()
  await expect(card(page)).toBeVisible()
  await page.goto('/#home')
  const item = eaItem(page)
  await expect(item.getByTestId('ea-bar-status')).toHaveText('Listening')
  await expect(item.getByTestId('ea-bar')).toHaveCSS('border-top-width', '0px')
  await page.goto('/#ea')
  await card(page).getByRole('button', { name: 'Hang up' }).tap()
  await expect(item.getByTestId('ea-bar')).toHaveCount(0)
})

test('with keys missing, Start EA call from the palette opens the EA page, which says what is missing', async ({
  page,
}) => {
  const missing = { ok: true, configured: false, missing: ['OPENAI_API_KEY'], model: 'gpt-4.1-mini', turn: true }
  await page.route('**/api/ea/health', async (route) => route.fulfill({ json: missing }))
  await page.goto('/#home')
  await (await fromMore(page, 'Search')).tap()
  const palette = page.getByRole('dialog', { name: 'Search Seti' })
  await palette.getByRole('combobox').fill('>Start EA call')
  await palette.getByRole('option', { name: /^Start EA call/ }).tap()
  await expect(page).toHaveURL(/#ea$/)
  await expect(main(page).getByRole('region', { name: 'EA setup' })).toContainText('The EA needs a few keys')
  await expectFitsPhone(page, 'the EA page that asks for its keys')
})
