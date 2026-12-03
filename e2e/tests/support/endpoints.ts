import type { APIRequestContext, Page } from '@playwright/test'
import type { ModelEndpoint, StartAgentInput } from '@seti/shared'
import { codexOff, codexStandIn, PINNED_CODEX } from './codex.js'
import { expect } from './fixtures.js'

/** A key no request ever carries: these specs start no Codex session. */
export const ENDPOINT_KEY = 'e2e-endpoint-key-never-shown'

export const ENDPOINT = {
  name: 'onprem',
  base_url: 'https://llm.onprem.example/v1',
  model: 'gemma-31b',
  context: '64',
}

/** Codex on with a stand-in program and no OpenAI key: only custom endpoints can start agents. */
export async function codexWithoutKey(request: APIRequestContext): Promise<void> {
  await codexOff(request)
  const response = await request.put('/api/runtimes/codex', {
    data: { enabled: true, program: codexStandIn(PINNED_CODEX) },
  })
  expect(response.ok(), 'PUT /api/runtimes/codex').toBe(true)
}

/** Adds the spec endpoint through the API, as the user. */
export async function addEndpoint(request: APIRequestContext): Promise<void> {
  const { context, ...fields } = ENDPOINT
  const response = await request.post('/api/runtimes/endpoints', {
    data: { ...fields, context_k: Number(context), key: ENDPOINT_KEY },
  })
  expect(response.ok(), 'POST /api/runtimes/endpoints').toBe(true)
}

/** Removes every custom endpoint the specs added, then turns Codex off. */
export async function dropEndpoints(request: APIRequestContext): Promise<void> {
  const status = (await (await request.get('/api/runtimes')).json()) as { data: { endpoints: ModelEndpoint[] } }
  for (const endpoint of status.data.endpoints) {
    await request.delete(`/api/runtimes/endpoints/${endpoint.name}`)
  }
  await codexOff(request)
}

/** Holds the start request and answers it with a refusal, so no agent or Codex session starts. */
export async function catchStart(page: Page): Promise<() => StartAgentInput | null> {
  let sent: StartAgentInput | null = null
  await page.route('**/api/tasks/start', async (route) => {
    sent = route.request().postDataJSON() as StartAgentInput
    await route.fulfill({ status: 409, json: { error: 'Held by the test' } })
  })
  return () => sent
}
