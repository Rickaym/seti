import type { EaProviderStatus } from '@seti/shared'
import { fakeProvider, GOOD_KEY, removeProvider, type FakeProvider } from './support/ea-provider.js'
import { apiData, expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'

let provider: FakeProvider

test.beforeEach(async ({ request }) => {
  provider = await fakeProvider()
  await removeProvider(request)
})

test.afterEach(async ({ request }) => {
  await removeProvider(request)
  await provider.close()
})

test("the EA's provider is set up and tested from a phone", async ({ page, request }) => {
  await page.goto('/#settings/ea')
  const card = page.getByRole('main').getByRole('region', { name: 'Provider' })
  await card.scrollIntoViewIfNeeded()
  await expect(card.getByTestId('ea-provider-source')).toHaveText('Host file')

  const endpoint = card.getByRole('group', { name: 'Service' }).getByRole('button', { name: 'Endpoint' })
  await expectTouchTarget(endpoint, 'Endpoint')
  await endpoint.tap()
  await card.getByRole('textbox', { name: 'Base URL' }).fill(provider.baseUrl)
  await card.getByRole('textbox', { name: 'Model' }).fill('e2e-phone-model')
  await card.getByLabel('Key').fill(GOOD_KEY)
  await expectFitsPhone(page, 'EA provider card filled in')

  const check = card.getByRole('button', { name: 'Test' })
  const save = card.getByRole('button', { name: 'Save' })
  await expectTouchTarget(check, 'Test')
  await expectTouchTarget(save, 'Save')
  await check.tap()
  const outcome = card.getByTestId('ea-provider-outcome')
  await expect(outcome).toContainText('Works: e2e-phone-model answered')

  await save.tap()
  await expect(outcome).toContainText('Provider saved.')
  await expect(card.getByTestId('ea-provider-source')).toHaveText('Seti settings')
  await expect(card.getByLabel('Key')).toHaveAttribute('placeholder', 'Replace')
  const stored = await apiData<EaProviderStatus>(request, '/ea/provider')
  expect(stored.stored).toMatchObject({ model: 'e2e-phone-model', key_set: true })
  await expectFitsPhone(page, 'EA provider card saved')

  const back = card.getByRole('button', { name: 'Host file' })
  await expectTouchTarget(back, 'Host file')
  await back.tap()
  await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).tap()
  await expect(card.getByTestId('ea-provider-source')).toHaveText('Host file')
})
