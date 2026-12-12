import type { APIRequestContext, Locator, Page } from '@playwright/test'
import type { ChangeRequest, Envelope, MessagePage, Task } from '@seti/shared'
import { setiPrompt } from './fake-claude.js'
import { PERMISSION_PROMPT } from './fake-permission.js'
import { PUSH_PROMPT } from './fake-question.js'
import { apiData, expect, unique } from './fixtures.js'
import { reachStatusItem } from './frame.js'
import { acknowledgeMissed } from './requests.js'

export const AWAY_WORDS = '[Away]'

/** The Away switch where the user finds it: the status bar, its Status line or the Status list. */
export const awayItem = async (page: Page, on: boolean): Promise<Locator> =>
  reachStatusItem(page, on ? /^Away on/ : 'Away off')

const MEMORY_CHANGE = { kind: 'command', line: '/seti:memory 12g' }

/** The agents whose change requests Away shelved, for clearAway to deny. */
const shelved: Task[] = []

/** Starts an agent with the prompt, outside the sandbox. */
export async function started(request: APIRequestContext, name: string, prompt: string): Promise<Task> {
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
  shelved.push(change)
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

/** Turns Away off, denies what it shelved and acknowledges its rows, so later specs start clean. */
export async function clearAway(request: APIRequestContext): Promise<void> {
  await request.put('/api/notifications/away', { data: { on: false, message: '', mode: 'hold' } })
  for (const task of shelved.splice(0)) {
    for (const pending of await apiData<ChangeRequest[]>(request, `/tasks/${task.id}/change-requests`)) {
      await request.post(`/api/tasks/${task.id}/change-requests/${pending.id}`, { data: { decision: 'deny' } })
    }
  }
  await acknowledgeMissed(request)
}
