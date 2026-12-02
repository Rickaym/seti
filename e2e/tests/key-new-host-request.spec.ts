import type { ChangeRequest, Connection } from '@seti/shared'
import { heldConnection, seedChangeRequest } from './support/change-requests.js'
import { EA_HEADERS } from './support/env.js'
import { apiData, expect, test } from './support/fixtures.js'

test('a request to send a held key to a new host shows the reach it adds, and Allow adds the host', async ({
  page,
  request,
}) => {
  const held = await heldConnection(request, 'NEWHOST_KEY', 'api.newhost.example.com')
  const carried = await request.put(`/api/connections/${held.id}/credentials`, { data: { profile_ids: ['default'] } })
  expect(carried.ok()).toBe(true)
  const change = { kind: 'api_key', env: 'NEWHOST_KEY', hosts: ['gw.newhost.example.com'], body: true, widen: true }
  const { taskId, requestId } = await seedChangeRequest(change, 'Asks for NEWHOST_KEY sent to gw.newhost.example.com')
  const refused = await request.post(`/api/tasks/${taskId}/change-requests/${requestId}`, {
    headers: EA_HEADERS,
    data: { decision: 'allow' },
  })
  expect(refused.status()).toBe(403)
  const still = await apiData<ChangeRequest[]>(request, `/tasks/${taskId}/change-requests`)
  expect(still.map((entry) => entry.state)).toEqual(['pending'])

  await page.goto(`/#agents/${taskId}`)
  const card = page.getByRole('main').getByRole('region', { name: /^Change request: / })
  await expect(card).toContainText('This agent asks to send NEWHOST_KEY to gw.newhost.example.com as well')
  await expect(card).toContainText('+ gw.newhost.example.com')
  await expect(card).toContainText('+ request bodies too')
  await expect(card).toContainText('Sent now to api.newhost.example.com')
  await expect(card).toContainText(/other agents? uses? newhost_key/)
  await expect(card.getByRole('img', { name: 'Send key' })).toBeVisible()
  await expect(card.getByLabel('Key for NEWHOST_KEY')).toHaveCount(0)
  await expect(card.getByRole('button', { name: 'Replace value' })).toHaveCount(0)
  await card.getByRole('button', { name: 'Allow', exact: true }).click()
  await expect(card).toHaveCount(0)
  await expect(page.getByRole('main').locator('[data-input="seti-allowed"]')).toContainText(
    "The user let Seti's proxy send NEWHOST_KEY to gw.newhost.example.com as well",
  )

  const after = (await apiData<Connection[]>(request, '/connections')).find((entry) => entry.id === held.id)
  expect(after).toMatchObject({ hosts: ['api.newhost.example.com', 'gw.newhost.example.com'], body: true })
  await request.delete(`/api/connections/${held.id}`)
})
