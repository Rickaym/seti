import { randomUUID } from 'node:crypto'
import type { Connection } from '@seti/shared'
import { expectKeyStaysSecret, heldConnection, seedChangeRequest } from './support/change-requests.js'
import { apiData, expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'

test('on the phone a held connection is allowed with a tap, and Replace value overrides it', async ({
  page,
  request,
}) => {
  const held = await heldConnection(request, 'PHONE_HELD_LOGIN', 'app.phoneheld.example.com')
  const change = { kind: 'api_key', env: 'PHONE_HELD_LOGIN', hosts: ['app.phoneheld.example.com'] }
  const { taskId, requestId } = await seedChangeRequest(change, 'Asks for use of the connection phone_held_login')
  const key = `phone-swap-${randomUUID()}`

  await page.goto(`/#agents/${taskId}`)
  const card = page.getByRole('main').getByRole('region', { name: /^Change request: / })
  await expect(card).toContainText('Let this agent use phone_held_login for ')
  await expect(card.getByLabel('Key for PHONE_HELD_LOGIN')).toHaveCount(0)
  const allow = card.getByRole('button', { name: 'Allow', exact: true })
  const replace = card.getByRole('button', { name: 'Replace value' })
  await card.scrollIntoViewIfNeeded()
  await expectFitsPhone(page, 'held connection request')
  for (const target of [allow, replace]) {
    await expectTouchTarget(target)
  }
  await replace.tap()
  const box = card.getByLabel('Key for PHONE_HELD_LOGIN')
  await expectTouchTarget(box)
  await expectFitsPhone(page, 'held connection request with Replace value')
  await box.fill(key)
  await allow.tap()
  await expect(card).toHaveCount(0)

  const after = (await apiData<Connection[]>(request, '/connections')).find((entry) => entry.id === held.id)
  expect(after).toMatchObject({ missing: [], profiles: [{ id: 'default' }] })
  await expectKeyStaysSecret(page, request, { taskId, requestId, key })
  await request.delete(`/api/connections/${held.id}`)
})
