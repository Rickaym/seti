import type { APIRequestContext } from '@playwright/test'
import type { BulkArchiveResult, Envelope } from '@seti/shared'
import { expect } from './fixtures.js'

/**
 * Stops and archives agents a spec started, so no turn and no request it raised stays for the
 * next spec. Archive refuses an agent still on its turn, such as one waiting on a request.
 */
export async function stopAndArchive(request: APIRequestContext, ids: readonly string[]): Promise<void> {
  for (const id of ids) {
    const stopped = await request.post(`/api/tasks/${id}/stop`, { data: {} })
    expect([200, 409], `POST /api/tasks/${id}/stop, 409 when it is not on a turn`).toContain(stopped.status())
  }
  let left = [...ids]
  await expect
    .poll(async () => {
      if (left.length === 0) {
        return []
      }
      const response = await request.post('/api/tasks/archive', { data: { task_ids: left, remove_worktree: false } })
      expect(response.ok(), 'POST /api/tasks/archive').toBe(true)
      const { refused } = ((await response.json()) as Envelope<BulkArchiveResult>).data
      left = refused.map((one) => one.task_id)
      return refused.map((one) => one.reason)
    })
    .toEqual([])
}
