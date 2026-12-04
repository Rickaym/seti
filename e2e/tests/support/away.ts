import type { APIRequestContext, Page } from '@playwright/test'
import type { AwayState, ChangeRequest, Envelope, MessagePage, Task } from '@seti/shared'
import { openSeedDb } from './db.js'
import { setiPrompt } from './fake-claude.js'
import { PERMISSION_PROMPT } from './fake-permission.js'
import { PUSH_PROMPT } from './fake-question.js'
import { apiData, expect, unique } from './fixtures.js'

export const AWAY_WORDS = 'Seti answered for the user, who is away:'

/** The Away switch in the status bar. */
export const awayItem = (page: Page, on: boolean) =>
  page.getByRole('contentinfo').getByRole('button', { name: on ? /^Away on/ : 'Away off' })

const MEMORY_CHANGE = { kind: 'command', line: '/seti:memory 12g' }

async function started(request: APIRequestContext, name: string, prompt: string): Promise<Task> {
  const response = await request.post('/api/tasks', { data: { title: unique(name), prompt, sandbox: false } })
  expect(response.ok(), 'POST /api/tasks').toBe(true)
  return ((await response.json()) as Envelope<Task>).data
}

/** The agent's update texts and its tool results, as its transcript stored them. */
export async function transcriptText(request: APIRequestContext, taskId: string): Promise<string> {
  const { messages } = await apiData<MessagePage>(request, `/tasks/${taskId}/messages?limit=80`)
  return JSON.stringify(messages)
}

/** Starts the three agents Away answers: a held call, a question and a change request. */
export async function askWhileAway(request: APIRequestContext): Promise<{ deploy: Task; ask: Task; change: Task }> {
  const deploy = await started(request, 'Away deploy', `Please ${PERMISSION_PROMPT}`)
  const ask = await started(request, 'Away question', PUSH_PROMPT)
  const reason = 'The build needs more memory.'
  const change = await started(request, 'Away change', setiPrompt('request_change', { change: MEMORY_CHANGE, reason }))
  for (const task of [deploy, ask]) {
    await expect.poll(async () => transcriptText(request, task.id)).toContain(AWAY_WORDS)
  }
  await expect
    .poll(async () => (await apiData<ChangeRequest[]>(request, `/tasks/${change.id}/change-requests`)).length)
    .toBe(1)
  for (const task of [deploy, ask, change]) {
    await expect.poll(async () => (await apiData<Task>(request, `/tasks/${task.id}`)).status).toBe('idle')
    expect((await apiData<Task>(request, `/tasks/${task.id}`)).blocked).toBeNull()
  }
  return { deploy, ask, change }
}

/** Turns Away off, denies what it shelved and forgets the summary, so later specs start clean. */
export async function clearAway(request: APIRequestContext): Promise<void> {
  await request.put('/api/notifications/away', { data: { on: false, message: '' } })
  const state = await apiData<AwayState>(request, '/notifications/away')
  for (const agent of state.last?.agents ?? []) {
    for (const pending of await apiData<ChangeRequest[]>(request, `/tasks/${agent.task_id}/change-requests`)) {
      await request.post(`/api/tasks/${agent.task_id}/change-requests/${pending.id}`, { data: { decision: 'deny' } })
    }
  }
  const db = openSeedDb()
  await db.run('UPDATE away_settings SET last_since = NULL')
  await db.close()
}
