import type { APIRequestContext, Locator, Page } from '@playwright/test'
import type { AwayState, ChangeRequest, Envelope, MessagePage, Task } from '@seti/shared'
import { setiPrompt } from './fake-claude.js'
import { PERMISSION_PROMPT } from './fake-permission.js'
import { apiData, expect, unique } from './fixtures.js'
import { fromMore, healthSheet, openStatus, reachSidebarTool, reachStatusItem } from './frame.js'
import { acknowledgeMissed } from './requests.js'

export const AWAY_WORDS = '[Away]'

/** Whether the page is phone-wide, where Away's tile and row sit under More. */
const narrow = (page: Page) => (page.viewportSize()?.width ?? Infinity) < 768

/** Away's row in Status, which picks the mode as it turns on: the list, or its sheet on a phone. */
export async function awayItem(page: Page, on: boolean): Promise<Locator> {
  const name = on ? /^Away (Flow )?on/ : 'Away off'
  if (!narrow(page)) {
    return reachStatusItem(page, name)
  }
  await openStatus(page)
  return healthSheet(page).getByRole('button', { name })
}

/** The Away tool, which turns Away on or off in one click: the sidebar's tools, or More's tiles. */
export async function awayTool(page: Page): Promise<Locator> {
  if (narrow(page)) {
    await expect(page.getByRole('dialog')).toHaveCount(0)
    return fromMore(page, 'Away')
  }
  return reachSidebarTool(page, 'Away', { exact: true })
}

/** Away as the server has it. */
export const awayState = async (request: APIRequestContext): Promise<AwayState> =>
  apiData<AwayState>(request, '/notifications/away')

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

const PUSH = { question: 'Push the fix to main?', header: 'Push', options: [{ label: 'Yes' }, { label: 'No' }] }

/**
 * Starts three agents while Away is on: a held call Away denies, a change request it shelves
 * and a question it leaves open for the user, which holds its idle agent in Needs you.
 */
export async function askWhileAway(request: APIRequestContext): Promise<{ deploy: Task; ask: Task; change: Task }> {
  const deploy = await started(request, 'Away deploy', `Please ${PERMISSION_PROMPT}`)
  const ask = await started(request, 'Away question', setiPrompt('ask_question', { questions: [PUSH] }))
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
  }
  for (const task of [deploy, change]) {
    expect((await apiData<Task>(request, `/tasks/${task.id}`)).blocked).toBeNull()
  }
  await expect
    .poll(async () => (await apiData<Task>(request, `/tasks/${ask.id}`)).blocked)
    .toBe(`Asks a question: ${PUSH.question}`)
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
