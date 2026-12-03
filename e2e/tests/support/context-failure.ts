import type { APIRequestContext, Page } from '@playwright/test'
import type { Envelope, Task } from '@seti/shared'
import { FAIL_PROMPT } from './fake-claude.js'
import { apiData, expect, unique } from './fixtures.js'

/** What an OpenAI-compatible server answers a request longer than its model's window. */
export const WINDOW_ERROR =
  "This model's maximum context length is 65536 tokens. However, your prompt contains at least 65537 input tokens (parameter=input_tokens, value=65537)"

/** Starts an agent whose first turn its model's window refused. */
export async function refusedAgent(request: APIRequestContext): Promise<string> {
  const response = await request.post('/api/tasks', {
    data: { title: unique('Window'), prompt: `Please ${FAIL_PROMPT} ${WINDOW_ERROR}`, sandbox: false },
  })
  expect(response.ok(), 'POST /api/tasks').toBe(true)
  const { id } = ((await response.json()) as Envelope<Task>).data
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${id}`)).status).toBe('error')
  return id
}

export const failureNotice = (page: Page) => page.getByRole('main').getByRole('region', { name: 'Turn failed' })
