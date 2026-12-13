import type { APIRequestContext, Locator, Page } from '@playwright/test'
import type { PendingRequests, Task } from '@seti/shared'
import { PERMISSION_PROMPT } from './fake-permission.js'
import { apiData, expect, unique } from './fixtures.js'
import { deployingAgent } from './requests.js'

/** Notes long enough that the first message leaves the screen once the second turn shows. */
const NOTES = Array.from({ length: 24 }, (_, n) => `Deploy note ${String(n + 1)}: check the release log.`)

async function allowPending(request: APIRequestContext, taskId: string): Promise<void> {
  const pending = await apiData<PendingRequests>(request, '/requests')
  const call = pending.permissions.find((entry) => entry.task_id === taskId)
  expect(call, 'the pending deploy call').toBeDefined()
  const response = await request.post(`/api/tasks/${taskId}/permission-requests/${call?.id ?? ''}`, {
    data: { decision: 'allow' },
  })
  expect(response.ok(), 'allow the first deploy').toBe(true)
}

/** An agent asked twice to deploy: the first call allowed, the second waiting on a card. */
export async function secondDeployWaits(request: APIRequestContext): Promise<string> {
  const task = await deployingAgent(request, unique('Own steps over a card'))
  await allowPending(request, task.id)
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${task.id}`)).blocked).toBeNull()
  const sent = await request.post(`/api/tasks/${task.id}/messages`, {
    data: { prompt: `${NOTES.join('\n')}\nPlease ${PERMISSION_PROMPT} again.` },
  })
  expect(sent.ok(), 'POST the second deploy').toBe(true)
  await expect
    .poll(async () => (await apiData<Task>(request, `/tasks/${task.id}`)).blocked)
    .toMatch(/^Asks to use Bash/)
  return task.id
}

/** Whether two boxes share any area; a missing box overlaps nothing. */
export const overlaps = (a: { x: number; y: number; width: number; height: number } | null, b: typeof a) =>
  a !== null && b !== null && a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

/** Your message steps never sit over the card, its answer buttons and note field included. */
export async function expectCardClear(page: Page, card: Locator): Promise<void> {
  const nav = page.getByTestId('own-message-nav')
  await expect(nav).toHaveCount(1)
  if (await nav.isVisible()) {
    expect(overlaps(await nav.boundingBox(), await card.boundingBox()), 'the message steps cover the card').toBe(false)
  }
}
