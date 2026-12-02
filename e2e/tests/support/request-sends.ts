import type { APIRequestContext, Locator, Page } from '@playwright/test'
import type { Envelope, Task } from '@seti/shared'
import { SLACK_CHANNEL, TOOL_CALL_PROMPT } from './fake-permission.js'
import { apiData, expect, unique } from './fixtures.js'
import { notice, showNotices } from './request-notices.js'
import { seedSlackNames } from './slack-names.js'
import { declareSlack } from './slack-server.js'

export const SLACK_SEND = 'mcp__plugin_slack_slack__slack_send_message'
export const SLACK_UPLOAD = 'mcp__plugin_slack_slack__slack_complete_file_upload'
export const WHATSAPP_CHATS = 'mcp__whatsapp__list_chats'

/** A deploy note over several lines, with a link whose label is not where it goes. */
const NOTE = [
  'Deploy 482 is live on staging.',
  'Smoke tests passed, error rate flat.',
  'Notes: [release notes](https://notes.example/482)',
  'Rollback plan unchanged.',
].join('\n')

const started: string[] = []

/** Starts an agent that asks for `tool` with `input` and returns it with its notification. */
export async function askedFor(
  page: Page,
  request: APIRequestContext,
  tool: string,
  input: Record<string, unknown>,
): Promise<{ task: Task; card: Locator }> {
  await seedSlackNames({ [SLACK_CHANNEL]: 'deploys' })
  declareSlack()
  const prompt = `Please ${TOOL_CALL_PROMPT}${JSON.stringify({ tool, input })}`
  const response = await request.post('/api/tasks', { data: { title: unique('Sender'), prompt, sandbox: false } })
  expect(response.ok(), 'POST /api/tasks').toBe(true)
  const { id } = ((await response.json()) as Envelope<Task>).data
  started.push(id)
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${id}`)).blocked).not.toBeNull()
  const task = await apiData<Task>(request, `/tasks/${id}`)
  await showNotices(page)
  const card = notice(page, 'Permission', task.title)
  await expect(card).toBeVisible()
  return { task, card }
}

export async function archiveSenders(request: APIRequestContext): Promise<void> {
  const ids = started.splice(0)
  if (ids.length > 0) {
    const response = await request.post('/api/tasks/archive', { data: { task_ids: ids, remove_worktree: false } })
    expect(response.ok(), 'POST /api/tasks/archive').toBe(true)
  }
}

/** The request's card in the agent's chat. */
export const sendCard = (page: Page) => page.getByRole('main').getByRole('region', { name: /^Permission request for/ })

export const deploySend = { channel_id: SLACK_CHANNEL, message: NOTE }

/** Adds a global rule for the rest of the test; returns what removes it. */
export async function addRule(
  request: APIRequestContext,
  behavior: 'review' | 'ask',
  rule: string,
): Promise<() => Promise<void>> {
  const response = await request.post('/api/permissions/rules', { data: { behavior, rule } })
  expect(response.ok(), 'POST /api/permissions/rules').toBe(true)
  const { id } = ((await response.json()) as Envelope<{ id: number }>).data
  return async () => {
    expect((await request.delete(`/api/permissions/rules/${String(id)}`)).ok()).toBe(true)
  }
}
