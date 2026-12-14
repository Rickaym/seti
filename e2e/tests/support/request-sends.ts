import fs from 'node:fs'
import path from 'node:path'
import type { APIRequestContext, Locator, Page } from '@playwright/test'
import type { Envelope, MessagePage, Task } from '@seti/shared'
import { stopAndArchive } from './archive-agents.js'
import { paths } from './env.js'
import { SLACK_CHANNEL, TOOL_CALL_PROMPT, type ReadFirst } from './fake-permission.js'
import { releaseStep } from './fake-steps.js'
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

/** Holds the call until Seti stored the read before it, a tool use and its result. */
async function readLanded(request: APIRequestContext, id: string, gate: string): Promise<void> {
  await expect
    .poll(async () => {
      const page = await apiData<MessagePage>(request, `/tasks/${id}/messages?limit=100`)
      return (JSON.stringify(page.messages).match(/toolu_read_/g) ?? []).length
    })
    .toBeGreaterThanOrEqual(2)
  releaseStep(gate, 0)
}

/** A call an agent asks for, after a read it makes first when `read` is given. */
interface Ask {
  tool: string
  input: Record<string, unknown>
  read?: Omit<ReadFirst, 'gate'>
}

/** Starts an agent that asks for `tool` with `input` and returns it with its notification. */
export const askedFor = async (page: Page, request: APIRequestContext, tool: string, input: Record<string, unknown>) =>
  askedAfter(page, request, { tool, input })

/** Starts an agent that makes the read, then asks for the call; returns it with its notification. */
export async function askedAfter(
  page: Page,
  request: APIRequestContext,
  { tool, input, read }: Ask,
): Promise<{ task: Task; card: Locator }> {
  await seedSlackNames({ [SLACK_CHANNEL]: 'deploys' })
  declareSlack()
  const gate = read === undefined ? null : fs.mkdtempSync(path.join(paths.root, 'read-gate-'))
  const first = read === undefined || gate === null ? {} : { read: { ...read, gate } }
  const prompt = `Please ${TOOL_CALL_PROMPT}${JSON.stringify({ tool, input, ...first })}`
  const response = await request.post('/api/tasks', { data: { title: unique('Sender'), prompt, sandbox: false } })
  expect(response.ok(), 'POST /api/tasks').toBe(true)
  const { id } = ((await response.json()) as Envelope<Task>).data
  started.push(id)
  if (gate !== null) {
    await readLanded(request, id, gate)
  }
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${id}`)).blocked).not.toBeNull()
  const task = await apiData<Task>(request, `/tasks/${id}`)
  await showNotices(page)
  const card = notice(page, 'Permission', task.title)
  await expect(card).toBeVisible()
  return { task, card }
}

export async function archiveSenders(request: APIRequestContext): Promise<void> {
  await stopAndArchive(request, started.splice(0))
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
