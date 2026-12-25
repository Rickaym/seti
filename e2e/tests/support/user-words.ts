import type { APIRequestContext, Locator } from '@playwright/test'
import type { Task, TeamMessage } from '@seti/shared'
import { setiPrompt } from './fake-claude.js'
import { apiData, expect } from './fixtures.js'
import { chatAgent, type ChatAgent } from './team-mute.js'

/** What the user tells the citing agent, and the excerpt it cites them by. */
const USER_WORDS = 'Yes, ship the parser fix to main once the checks pass'
const EXCERPT = 'ship the parser fix'

/** Sends the fake agent a prompt and waits for its turn to end. */
async function says(request: APIRequestContext, id: string, prompt: string): Promise<void> {
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${id}`)).status).toBe('idle')
  expect((await request.post(`/api/tasks/${id}/messages`, { data: { prompt } })).ok()).toBe(true)
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${id}`)).status).toBe('idle')
}

/** Spells every character as a JSON escape, so the call's own prompt never holds the cited words. */
const escaped = (text: string) =>
  Array.from(text, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`).join('')

export interface CitedWords {
  citer: ChatAgent
  recipient: ChatAgent
  text: string
}

/**
 * Two fake agents: the user tells the first one USER_WORDS, the first cites them on a direct
 * message to the second, and the second reads the receipt once.
 */
export async function seedCitedWords(request: APIRequestContext): Promise<CitedWords> {
  const citer = await chatAgent(request, 'Citing agent')
  const recipient = await chatAgent(request, 'Recipient agent')
  await says(request, citer.id, USER_WORDS)
  const text = `Please merge the parser fix, @${recipient.handle}`
  const call = setiPrompt('post_team_chat', { text, to: recipient.handle, cite: '@CITE@' })
  await says(request, citer.id, call.replace('@CITE@', escaped(EXCERPT)))
  const messages = await apiData<TeamMessage[]>(request, '/team/messages?limit=200')
  const sent = messages.find((message) => message.text === text)
  expect(sent?.receipt?.words).toBe(USER_WORDS)
  const messageId = sent?.id ?? 0
  await says(request, recipient.id, setiPrompt('read_team_chat', { receipt: messageId }))
  return { citer, recipient, text }
}

/** The opened receipt shows the user's words, the citing agent and the one read. */
export async function expectReceipt(detail: Locator, seed: CitedWords): Promise<void> {
  await expect(detail.getByTestId('plain-message').first()).toHaveText(USER_WORDS)
  await expect(detail).toContainText(`@${seed.citer.handle} showed`)
  await expect(detail.getByTestId('user-words-state')).toContainText('read it once')
}
