import { createHash } from 'node:crypto'
import type { PermissionRequest } from '@seti/shared'
import { PERMISSION_COMMAND } from './support/fake-permission.js'
import { apiData, expect, nextApiResponse, test } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { deployingAgent, requestsGroup, settleOthers } from './support/requests.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test('a notification opens only its request and a stale tap never substitutes another', async ({ page, request }) => {
  const other = await deployingAgent(request, 'Other requester')
  const target = await deployingAgent(request, 'Notification target')
  const [call] = await apiData<PermissionRequest[]>(request, `/tasks/${target.id}/permission-requests`)
  expect(call?.state).toBe('pending')
  const id = call?.id ?? ''
  const hash = createHash('sha256').update(`permission:${id}`).digest('base64url')
  const tag = `decision-${hash}`
  const receipt = nextApiResponse(page, 'POST', '/notifications/requests/seen')
  await page.goto(`/#requests/${tag}`)
  await expect(requestsGroup(page, target.title)).toContainText(PERMISSION_COMMAND)
  await expect(requestsGroup(page, other.title)).toHaveCount(0)
  const response = await receipt
  expect(response.status()).toBe(204)
  expect(response.request().postDataJSON()).toMatchObject({ tag, opened: true, device_id: expect.any(String) })

  const answer = await request.post(`/api/tasks/${target.id}/permission-requests/${id}`, { data: { decision: 'deny' } })
  expect(answer.ok()).toBe(true)
  await page.reload()
  await expect(page.getByText('This request is no longer waiting for an answer.')).toBeVisible()
  await expect(requestsGroup(page, other.title)).toHaveCount(0)
  await page.getByRole('button', { name: 'All requests', exact: true }).click()
  await expect(requestsGroup(page, other.title)).toBeVisible()
  await settleOthers(request, [])
})
