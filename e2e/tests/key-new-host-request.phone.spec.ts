import type { Connection } from '@seti/shared'
import { heldConnection, seedChangeRequest } from './support/change-requests.js'
import { apiData, expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'

test('on the phone a request to send a held key to a new host fits and is allowed with a tap', async ({
  page,
  request,
}) => {
  const held = await heldConnection(request, 'PHONE_REACH_KEY', 'api.phonereach.example.com')
  const carried = await request.put(`/api/connections/${held.id}/credentials`, { data: { profile_ids: ['default'] } })
  expect(carried.ok()).toBe(true)
  const host = 'gateway-with-a-long-name.staging.phonereach.example.com'
  const change = { kind: 'api_key', env: 'PHONE_REACH_KEY', hosts: [host], widen: true }
  const { taskId } = await seedChangeRequest(change, `Asks for PHONE_REACH_KEY sent to ${host}`)

  await page.goto(`/#agents/${taskId}`)
  const card = page.getByRole('main').getByRole('region', { name: /^Change request: / })
  await expect(card).toContainText(`This agent asks to send PHONE_REACH_KEY to ${host} as well`)
  await expect(card).toContainText('Sent now to api.phonereach.example.com')
  await expect(card.getByLabel('Key for PHONE_REACH_KEY')).toHaveCount(0)
  const allow = card.getByRole('button', { name: 'Allow', exact: true })
  const deny = card.getByRole('button', { name: 'Deny', exact: true })
  await card.scrollIntoViewIfNeeded()
  await expectFitsPhone(page, 'request to send a held key to a new host')
  for (const target of [allow, deny]) {
    await expectTouchTarget(target)
  }
  await allow.tap()
  await expect(card).toHaveCount(0)

  const after = (await apiData<Connection[]>(request, '/connections')).find((entry) => entry.id === held.id)
  expect(after?.hosts).toEqual(['api.phonereach.example.com', host])
  await request.delete(`/api/connections/${held.id}`)
})
