import type { APIRequestContext, Page } from '@playwright/test'
import type { Envelope, StorageOverview, Task } from '@seti/shared'
import { ROOMY_DISK, writeDisk } from './env.js'
import { apiData, expect, unique } from './fixtures.js'

const GB = 1024 ** 3

/** A 500 GB disk with 8 GB free: under its 25 GB floor and over its 12.5 GB critical level. */
const UNDER_FLOOR = { free: 8 * GB, total: 500 * GB }

/** The line a waiting agent shows while the disk reads as UNDER_FLOOR. */
export const DISK_LINE = 'Waits for disk space: 8.0 GB free, floor 25 GB'

/** Sets the disk under or back over Seti's floor, and waits until the server has read it. */
export async function setFloor(request: APIRequestContext, under: boolean): Promise<void> {
  writeDisk(under ? UNDER_FLOOR : ROOMY_DISK)
  await expect
    .poll(async () => (await apiData<StorageOverview>(request, '/storage')).health.floor.under, { timeout: 20_000 })
    .toBe(under)
}

/** A new agent that finished its first turn, then got a message under the disk floor. */
export async function diskWaitingAgent(request: APIRequestContext, name: string, message: string): Promise<Task> {
  const response = await request.post('/api/tasks', { data: { title: unique(name), prompt: 'Start', sandbox: false } })
  expect(response.ok(), 'POST /api/tasks').toBe(true)
  const { id } = ((await response.json()) as Envelope<Task>).data
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${id}`)).status).toBe('idle')
  await setFloor(request, true)
  const sent = await request.post(`/api/tasks/${id}/messages`, { data: { prompt: message } })
  expect(sent.ok(), 'POST /api/tasks/:id/messages').toBe(true)
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${id}`)).status).toBe('waiting')
  return apiData<Task>(request, `/tasks/${id}`)
}

/** The notice under a disk-waiting agent's transcript. */
export const diskNotice = (page: Page) => page.getByRole('main').getByRole('region', { name: 'Waits for disk space' })

/** The Storage page's floor and reserve. */
export const floorRegion = (page: Page) => page.getByRole('main').getByRole('region', { name: 'Disk floor' })
