import type { APIRequestContext, Page } from '@playwright/test'
import type { Envelope, SystemInfo, Task } from '@seti/shared'
import { ROOMY_MEMORY, writeMemory } from './env.js'
import { apiData, expect, unique } from './fixtures.js'

const GB = 1024 ** 3

/** A 32 GB host with 2 GB available: under its 3.2 GB floor; turns start again at 3.84 GB. */
const UNDER_FLOOR = { available: 2 * GB, total: 32 * GB }

/** The line a waiting agent shows while memory reads as UNDER_FLOOR. */
export const MEMORY_LINE = 'Waits for memory: 2.0 GB free, needs 3.8 GB'

/** Sets available memory under or back over Seti's floor, and waits until the server has read it. */
export async function setMemoryFloor(request: APIRequestContext, under: boolean): Promise<void> {
  writeMemory(under ? UNDER_FLOOR : ROOMY_MEMORY)
  await expect
    .poll(async () => (await apiData<SystemInfo>(request, '/system')).memory.under, { timeout: 20_000 })
    .toBe(under)
}

/** A new agent that finished its first turn, then got a message under the memory floor. */
export async function memoryWaitingAgent(request: APIRequestContext, name: string, message: string): Promise<Task> {
  const response = await request.post('/api/tasks', { data: { title: unique(name), prompt: 'Start', sandbox: false } })
  expect(response.ok(), 'POST /api/tasks').toBe(true)
  const { id } = ((await response.json()) as Envelope<Task>).data
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${id}`)).status).toBe('idle')
  await setMemoryFloor(request, true)
  const sent = await request.post(`/api/tasks/${id}/messages`, { data: { prompt: message } })
  expect(sent.ok(), 'POST /api/tasks/:id/messages').toBe(true)
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${id}`)).status).toBe('waiting')
  return apiData<Task>(request, `/tasks/${id}`)
}

/** The notice under a memory-waiting agent's transcript. */
export const memoryNotice = (page: Page) => page.getByRole('main').getByRole('region', { name: 'Waits for memory' })
