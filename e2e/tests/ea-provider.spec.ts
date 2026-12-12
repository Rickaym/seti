import type { AuditPage, EaProviderStatus } from '@seti/shared'
import { BAD_KEY, fakeProvider, GOOD_KEY, removeProvider, type FakeProvider } from './support/ea-provider.js'
import { apiData, expect, test } from './support/fixtures.js'

let provider: FakeProvider

test.beforeEach(async ({ request }) => {
  provider = await fakeProvider()
  await removeProvider(request)
})

test.afterEach(async ({ request }) => {
  await removeProvider(request)
  await provider.close()
})

test("the EA's provider is tested, saved with a write-only key and removed again", async ({ page, request }) => {
  await page.goto('/#settings/ea')
  const card = page.getByRole('main').getByRole('region', { name: 'Provider' })
  await expect(card.getByTestId('ea-provider-source')).toHaveText('Host file')
  await expect(card.getByRole('button', { name: 'Host file' })).toHaveCount(0)

  await card.getByRole('group', { name: 'Service' }).getByRole('button', { name: 'Endpoint' }).click()
  await card.getByRole('textbox', { name: 'Base URL' }).fill(provider.baseUrl)
  await card.getByRole('textbox', { name: 'Model' }).fill('e2e-model')
  const save = card.getByRole('button', { name: 'Save' })
  await expect(save).toBeDisabled()
  const key = card.getByLabel('Key')
  await expect(key).toHaveAttribute('type', 'password')
  await key.fill(BAD_KEY)

  await card.getByRole('button', { name: 'Test' }).click()
  const outcome = card.getByTestId('ea-provider-outcome')
  await expect(outcome).toContainText('answered 401: Incorrect API key provided')
  await expect(outcome).not.toContainText(BAD_KEY)
  expect(provider.calls.at(-1)).toEqual({ path: '/v1/chat/completions', key: BAD_KEY })

  await key.fill(GOOD_KEY)
  await card.getByRole('button', { name: 'Test' }).click()
  await expect(outcome).toHaveText(/^Works: e2e-model answered at localhost:\d+$/)

  await expect(card).toContainText('Saving restarts the EA, which ends a live call.')
  await save.click()
  await expect(outcome).toContainText('Provider saved. The EA is not running; it takes this when it starts.')
  await expect(card.getByTestId('ea-provider-source')).toHaveText('Seti settings')
  await expect(key).toHaveValue('')
  await expect(key).toHaveAttribute('placeholder', 'Replace')
  await expect(card).toContainText('Set. Seti never shows it')

  const status = await request.get('/api/ea/provider')
  const text = await status.text()
  expect(text).not.toContain(GOOD_KEY)
  expect((JSON.parse(text) as { data: EaProviderStatus }).data.stored).toMatchObject({
    kind: 'endpoint',
    model: 'e2e-model',
    key_set: true,
  })
  const audit = await apiData<AuditPage>(request, '/audit?kind=ea.provider_changed&limit=1')
  expect(audit.events[0]).toMatchObject({
    summary: expect.stringMatching(/^EA provider set to e2e-model at localhost/),
  })
  expect(JSON.stringify(audit)).not.toContain(GOOD_KEY)

  await page.reload()
  await expect(card.getByRole('textbox', { name: 'Model' })).toHaveValue('e2e-model')
  await expect(card.getByRole('textbox', { name: 'Base URL' })).toHaveValue(provider.baseUrl)
  await card.getByRole('button', { name: 'Test' }).click()
  await expect(outcome).toContainText('Works: e2e-model answered')
  expect(provider.calls.at(-1)?.key).toBe(GOOD_KEY)

  await card.getByRole('group', { name: 'Service' }).getByRole('button', { name: 'OpenAI' }).click()
  await expect(card).toContainText('Set for another host. Give the key for this one.')
  await expect(save).toBeDisabled()
  await card.getByRole('group', { name: 'Service' }).getByRole('button', { name: 'Endpoint' }).click()

  await card.getByRole('button', { name: 'Host file' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click()
  await expect(card.getByTestId('ea-provider-source')).toHaveText('Host file')
  await expect.poll(async () => (await apiData<EaProviderStatus>(request, '/ea/provider')).stored).toBeNull()
})
