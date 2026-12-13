import type { APIRequestContext, Locator } from '@playwright/test'
import type { AuditPage, Envelope, MessagePage, Task, TeamMember } from '@seti/shared'
import { setiPrompt } from './fake-claude.js'
import { apiData, expect, unique } from './fixtures.js'

export const DEAFENED_HINT = 'Deafened: no group chat message reaches this agent on its own; it still reads and posts'
export const MUTED_HINT =
  'Muted: this agent and its workers cannot post, send direct messages or hand over files in the group chat; it still reads, receives and works'
const MUTED_REPLY = 'The user has muted you in the group chat'

export interface ChatAgent {
  id: string
  handle: string
  hello: string
}

/** Sends the fake agent a prompt and waits for its turn to end. */
async function agentSays(request: APIRequestContext, id: string, prompt: string): Promise<void> {
  expect((await request.post(`/api/tasks/${id}/messages`, { data: { prompt } })).ok()).toBe(true)
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${id}`)).status).toBe('idle')
}

/** A fake agent at Seti control Full that has said hello in the group chat. */
export async function chatAgent(request: APIRequestContext, title: string): Promise<ChatAgent> {
  const response = await request.post('/api/tasks', {
    data: { title: unique(title), prompt: 'Say hello', sandbox: false },
  })
  expect(response.ok(), 'POST /api/tasks').toBe(true)
  const { id } = ((await response.json()) as Envelope<Task>).data
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${id}`)).status).toBe('idle')
  expect((await request.patch(`/api/tasks/${id}`, { data: { seti_control: 'full' } })).ok()).toBe(true)
  const { handle } = await apiData<TeamMember>(request, `/team/members/${id}`)
  const hello = `hello from ${handle}`
  await agentSays(request, id, setiPrompt('post_team_chat', { text: hello }))
  return { id, handle, hello }
}

/** The fake agent tries to post while muted: it hears the refusal and nothing reaches the chat. */
export async function expectPostRefused(request: APIRequestContext, agent: ChatAgent, chat: Locator): Promise<void> {
  const text = unique('not for the chat')
  await agentSays(request, agent.id, setiPrompt('post_team_chat', { text }))
  const rows = await apiData<MessagePage>(request, `/tasks/${agent.id}/messages?limit=200`)
  expect(JSON.stringify(rows.messages)).toContain(MUTED_REPLY)
  await expect(chat.getByTestId('team-message').filter({ hasText: text })).toHaveCount(0)
  const audit = await apiData<AuditPage>(request, '/audit?kind=team.post_refused')
  expect(audit.events.find((event) => event.subject_id === agent.id)?.detail).toMatchObject({ channel: 'post' })
  expect(JSON.stringify(audit.events)).not.toContain(text)
}
