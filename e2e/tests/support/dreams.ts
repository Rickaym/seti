import type { APIRequestContext, Page } from '@playwright/test'
import type { DreamRun, Envelope, Revision, Task } from '@seti/shared'
import { apiData, expect, unique } from './fixtures.js'

/** Starts a sandboxed agent and waits until its first turn ended, so it may dream. */
export async function idleAgent(request: APIRequestContext): Promise<string> {
  const response = await request.post('/api/tasks', { data: { title: unique('Dreamer'), prompt: 'Please say hello' } })
  expect(response.ok(), 'POST /api/tasks').toBe(true)
  const { id } = ((await response.json()) as Envelope<Task>).data
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${id}`)).status).toBe('idle')
  return id
}

/** Who made the agent's newest memory change: Seti's dream, or the user's undo. */
export async function lastMemoryActor(request: APIRequestContext, id: string): Promise<string | null> {
  const revisions = await apiData<Revision[]>(request, `/revisions?object_type=memory_file&task_id=${id}`)
  return revisions[0]?.actor ?? null
}

export const dreams = (page: Page) => page.getByRole('group', { name: 'Dreams' })

/** Starts Dream now for every agent, waiting while an earlier pass still runs. */
export async function dreamNow(request: APIRequestContext): Promise<void> {
  await expect
    .poll(async () => (await request.post('/api/dreams/now', { data: {} })).status(), { timeout: 30_000 })
    .toBe(200)
}

/** Waits until the agent's newest dream ended, and answers it. */
export async function dreamt(request: APIRequestContext, id: string): Promise<DreamRun> {
  let last: DreamRun | undefined
  await expect
    .poll(
      async () => {
        last = (await apiData<DreamRun[]>(request, `/tasks/${id}/dreams`))[0]
        return last?.state ?? 'none'
      },
      { timeout: 30_000 },
    )
    .toMatch(/^(done|stopped|failed|cut)$/)
  if (last === undefined) {
    throw new Error('no dream')
  }
  return last
}

/** Opens the Dreams log afresh, so its sidebar entry has read that dreams ran. */
export async function openDreams(page: Page): Promise<void> {
  await page.goto('/#dreaming.dreams')
  await page.reload()
  await expect(page.getByRole('region', { name: 'Results' })).toBeVisible()
}

/** The log's row of one agent's dream in the newest night. */
export async function dreamRow(page: Page, request: APIRequestContext, id: string) {
  const { title } = await apiData<Task>(request, `/tasks/${id}`)
  return page
    .getByRole('region', { name: 'Nights' })
    .getByRole('list')
    .first()
    .getByRole('listitem')
    .filter({ hasText: title })
}
