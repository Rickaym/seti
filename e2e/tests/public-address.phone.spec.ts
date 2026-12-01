import { randomUUID } from 'node:crypto'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { clearPublicAddresses, HOOKS_ADDRESS, newWebhook, SHARE_ADDRESS } from './support/public-address.js'
import { seedShareAgent, setSharing, shareByApi } from './support/shares.js'

test.beforeEach(async ({ request }) => {
  await setSharing(request, true)
})

test.afterEach(async ({ request }) => {
  await clearPublicAddresses(request)
  expect((await request.post('/api/shares/revoke-all', { data: {} })).ok()).toBe(true)
  await setSharing(request, false)
})

test('a phone sets the share address, and the next link uses it', async ({ page, request }) => {
  const { id } = await seedShareAgent()
  await page.goto('/#settings/sharing')
  const address = page.getByRole('textbox', { name: 'Public address' })
  await address.tap()
  await address.fill(SHARE_ADDRESS)
  const save = page.getByRole('button', { name: 'Save' })
  await expectTouchTarget(save)
  await expectFitsPhone(page, 'the sharing settings with an address')
  await save.tap()
  await expect(page.getByText('Public address saved')).toBeVisible()
  expect(await shareByApi(request, id, 'notes.md')).toMatch(new RegExp(`^${SHARE_ADDRESS}/share/`))
})

test('a phone sets the webhook address, and the webhook card shows it', async ({ page, request }) => {
  const { channel } = await newWebhook(request, `E2E phone address ${randomUUID().slice(0, 8)}`)
  await page.goto('/#settings/channels')
  const card = page.getByRole('region', { name: 'Webhook address' })
  await card.getByRole('textbox', { name: 'Public address' }).fill(HOOKS_ADDRESS)
  await expectFitsPhone(page, 'the channels settings with an address')
  await card.getByRole('button', { name: 'Save' }).tap()
  await expect(page.getByTestId('channel-url').filter({ hasText: channel.path })).toHaveText(
    `${HOOKS_ADDRESS}${channel.path}`,
  )
  await request.delete(`/api/channels/${channel.id}`)
})
