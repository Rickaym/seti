import type { APIRequestContext, Page } from '@playwright/test'
import type { Connection, Envelope, Task } from '@seti/shared'
import { heldConnection } from './change-requests.js'
import { setiPrompt } from './fake-claude.js'
import { apiData, expect, unique } from './fixtures.js'
import { lastToolResult } from './questions.js'

export const AGAIN_HOST = 'api.again.example.com'
export const AGAIN_REASON =
  'The service answers 401 Unauthorized with this key on every call to the instances endpoint since this morning.'

/** A connection that holds a value, in the default credential every new agent uses. */
export async function heldInDefault(request: APIRequestContext, env: string): Promise<Connection> {
  const held = await heldConnection(request, env, AGAIN_HOST)
  const put = await request.put(`/api/connections/${held.id}/credentials`, { data: { profile_ids: ['default'] } })
  expect(put.ok(), 'PUT /api/connections/:id/credentials').toBe(true)
  return held
}

/** Starts a sandboxed agent that asks for a new value of the variable and waits until it holds it. */
export async function askAgainAgent(request: APIRequestContext, name: string, env: string): Promise<Task> {
  const input = { name: env, purpose: 'For the GPU rentals', hosts: [AGAIN_HOST], reason: AGAIN_REASON }
  const response = await request.post('/api/tasks', {
    data: { title: unique(name), prompt: setiPrompt('ask_secret', input), sandbox: true },
  })
  expect(response.ok(), 'POST /api/tasks').toBe(true)
  const task = ((await response.json()) as Envelope<Task>).data
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${task.id}`)).blocked).toMatch(/^Asks /)
  return apiData<Task>(request, `/tasks/${task.id}`)
}

/** The agent's call went on with the outcome, and no transcript, question or page shows the value. */
export async function expectSavedAndKeptOut(page: Page, request: APIRequestContext, task: Task, value: string) {
  await expect
    .poll(async () => lastToolResult(request, task.id))
    .toMatch(new RegExp(`^The user saved a new value of [A-Z0-9_]+ for ${AGAIN_HOST}\\.`))
  const transcript = await request.get(`/api/tasks/${task.id}/messages?limit=200`)
  expect(await transcript.text()).not.toContain(value)
  const asked = await request.get(`/api/questions?task_id=${task.id}&all=true`)
  expect(await asked.text()).not.toContain(value)
  const audit = await request.get('/api/audit?kind=system.secret_set')
  expect(await audit.text()).toContain(task.id)
  expect(await audit.text()).not.toContain(value)
  expect(await page.content()).not.toContain(value)
}
