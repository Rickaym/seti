import { randomUUID } from 'node:crypto'
import type { ChangeRequest, Connection } from '@seti/shared'
import { expectKeyStaysSecret, heldConnection, seedChangeRequest } from './support/change-requests.js'
import { EA_HEADERS } from './support/env.js'
import { apiData, expect, test } from './support/fixtures.js'

test('a request for a connection that holds its value shows Allow with no input, and Allow grants it', async ({
  page,
  request,
}) => {
  const held = await heldConnection(request, 'HELD_LOGIN', 'app.held.example.com')
  const change = { kind: 'api_key', env: 'HELD_LOGIN', hosts: ['app.held.example.com'], body: true }
  const eaAsk = await seedChangeRequest(change, 'Asks for use of the existing connection held_login')
  const refused = await request.post(`/api/tasks/${eaAsk.taskId}/change-requests/${eaAsk.requestId}`, {
    headers: EA_HEADERS,
    data: { decision: 'allow' },
  })
  expect(refused.status()).toBe(403)
  const still = await apiData<ChangeRequest[]>(request, `/tasks/${eaAsk.taskId}/change-requests`)
  expect(still.map((entry) => entry.state)).toEqual(['pending'])

  await page.goto(`/#agents/${eaAsk.taskId}`)
  const card = page.getByRole('main').getByRole('region', { name: /^Change request: / })
  await expect(card).toContainText('Let this agent use held_login for ')
  await expect(card).toContainText('+ held_login for app.held.example.com, in request bodies too')
  await expect(card.getByLabel('Key for HELD_LOGIN')).toHaveCount(0)
  await expect(card.getByRole('button', { name: 'Replace value' })).toHaveAttribute('aria-pressed', 'false')
  await card.getByRole('button', { name: 'Allow', exact: true }).click()
  await expect(card).toHaveCount(0)
  await expect(page.getByRole('main').locator('[data-input="seti-allowed"]')).toContainText(
    'The user let you use the connection held_login',
  )

  const after = (await apiData<Connection[]>(request, '/connections')).find((entry) => entry.id === held.id)
  expect(after).toMatchObject({ missing: [], body: true, profiles: [{ id: 'default' }] })
  await request.delete(`/api/connections/${held.id}`)
})

test('Replace value reveals the input and replaces the stored value as it allows', async ({ page, request }) => {
  const held = await heldConnection(request, 'SWAP_LOGIN', 'app.swap.example.com')
  const change = { kind: 'api_key', env: 'SWAP_LOGIN', hosts: ['app.swap.example.com'] }
  const { taskId, requestId } = await seedChangeRequest(change, 'Asks for use of the existing connection swap_login')
  const key = `swap-${randomUUID()}`

  await page.goto(`/#agents/${taskId}`)
  const card = page.getByRole('main').getByRole('region', { name: /^Change request: / })
  const replace = card.getByRole('button', { name: 'Replace value' })
  await replace.click()
  await expect(replace).toHaveAttribute('aria-pressed', 'true')
  const box = card.getByLabel('Key for SWAP_LOGIN')
  await expect(box).toHaveAttribute('type', 'password')
  await box.fill(key)
  await card.getByRole('button', { name: 'Allow', exact: true }).click()
  await expect(card).toHaveCount(0)
  await expect(page.getByRole('main').locator('[data-input="seti-allowed"]')).toContainText(
    'The user let you use the connection swap_login with a new value',
  )
  await expectKeyStaysSecret(page, request, { taskId, requestId, key })
  await request.delete(`/api/connections/${held.id}`)
})
