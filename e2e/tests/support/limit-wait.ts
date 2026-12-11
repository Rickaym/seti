import type { APIRequestContext, Page } from '@playwright/test'
import type { Envelope, Task } from '@seti/shared'
import { planLimitPrompt } from './fake-plan-limit.js'
import { apiData, expect, unique } from './fixtures.js'

/** A new agent whose first turn the five-hour plan limit stopped, once it waits for the reset. */
export async function limitedAgent(request: APIRequestContext, name: string): Promise<Task> {
  const title = unique(name)
  const response = await request.post('/api/tasks', { data: { title, prompt: planLimitPrompt(title), sandbox: false } })
  expect(response.ok(), 'POST /api/tasks').toBe(true)
  const { id } = ((await response.json()) as Envelope<Task>).data
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${id}`)).status).toBe('waiting')
  return apiData<Task>(request, `/tasks/${id}`)
}

/** The notice under a waiting agent's transcript. */
export const limitNotice = (page: Page) => page.getByRole('main').getByRole('region', { name: 'Waiting for limit' })

/** The line the notice opens with, in the browser's clock. */
export function limitLine(task: Task): string {
  const at = new Date(task.limit_wait?.continues_at ?? '')
  const clock = at.toLocaleString('en-US', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' })
  return `Waiting for limit, continues at ${clock}`
}
