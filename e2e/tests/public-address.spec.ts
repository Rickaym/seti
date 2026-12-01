import { randomUUID } from 'node:crypto'
import { expect, test } from './support/fixtures.js'
import { clearPublicAddresses, HOOKS_ADDRESS, newWebhook, SHARE_ADDRESS } from './support/public-address.js'
import { seedShareAgent, setSharing, shareByApi } from './support/shares.js'
import { filesPanel, openViewerFile } from './support/viewer-files.js'

test.use({ allowedHttpStatuses: [400], failureToasts: true })

test.beforeEach(async ({ request }) => {
  await setSharing(request, true)
})

test.afterEach(async ({ request }) => {
  await clearPublicAddresses(request)
  expect((await request.post('/api/shares/revoke-all', { data: {} })).ok()).toBe(true)
  await setSharing(request, false)
})

test('a share address set in Settings makes new links on it, and older links still open', async ({
  page,
  request,
  baseURL,
}) => {
  const { id } = await seedShareAgent()
  const older = await shareByApi(request, id, 'page.html')
  expect(older.startsWith(`${baseURL ?? ''}/share/`)).toBe(true)

  await page.goto('/#settings/sharing')
  const address = page.getByRole('textbox', { name: 'Public address' })
  await address.fill('http://share.example.com')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('must be a bare https origin')).toBeVisible()
  await address.fill(SHARE_ADDRESS)
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Public address saved')).toBeVisible()
  await page.reload()
  await expect(address).toHaveValue(SHARE_ADDRESS)

  await page.goto(`/#agents/${id}`)
  await page.getByRole('button', { name: 'Files', exact: true }).click()
  await openViewerFile(page, 'notes.md')
  await filesPanel(page).getByTestId('viewer-header').getByRole('button', { name: 'Share' }).click()
  const dialog = page.getByRole('dialog', { name: 'Share notes.md' })
  await dialog.getByRole('button', { name: 'Create link' }).click()
  await expect(dialog.getByRole('textbox', { name: 'Share link' })).toHaveValue(
    new RegExp(`^${SHARE_ADDRESS}/share/[A-Za-z0-9_-]{43}$`),
  )
  expect((await request.get(older)).status()).toBe(200)
})

test('a webhook address set in Settings shows on each webhook card', async ({ page, request }) => {
  const { channel } = await newWebhook(request, `E2E address ${randomUUID().slice(0, 8)}`)
  await page.goto('/#settings/channels')
  const card = page.getByRole('region', { name: 'Webhook address' })
  await card.getByRole('textbox', { name: 'Public address' }).fill(HOOKS_ADDRESS)
  await card.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByTestId('channel-url').filter({ hasText: channel.path })).toHaveText(
    `${HOOKS_ADDRESS}${channel.path}`,
  )
  await request.delete(`/api/channels/${channel.id}`)
})
