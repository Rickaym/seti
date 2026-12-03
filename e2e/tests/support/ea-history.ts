import type { APIRequestContext, Locator, Page } from '@playwright/test'
import type { EaHealth } from '@seti/shared'
import { EA_HEADERS } from './env.js'
import { expect } from './fixtures.js'

const READY: EaHealth = {
  ok: true,
  configured: true,
  missing: [],
  model: 'gpt-4.1-mini',
  text_model: 'gpt-4.1',
  chat_missing: [],
  turn: true,
}

/** The numbered line each seeded turn says, so a spec can look for the first and the last. */
export const turnText = (n: number) => `Turn ${String(n).padStart(4, '0')} of the long chat`

/** Stores `count` alternating typed turns, oldest first, after forgetting the conversation. */
export async function seedLongChat(request: APIRequestContext, count: number): Promise<void> {
  expect((await request.delete('/api/ea/history')).ok()).toBe(true)
  expect((await request.post('/api/ea/inbox/read', { data: {} })).ok()).toBe(true)
  for (let start = 0; start < count; start += 100) {
    const entries = Array.from({ length: Math.min(100, count - start) }, (_, index) => {
      const n = start + index
      const role = n % 2 === 0 ? 'user' : 'assistant'
      return { kind: 'chat', message: { role, content: turnText(n) } }
    })
    const res = await request.post('/api/ea/history/messages', { headers: EA_HEADERS, data: { entries } })
    expect(res.ok(), 'POST /api/ea/history/messages').toBe(true)
  }
}

/** Records every history request the page sends, by its query string. */
export function historyRequests(page: Page): string[] {
  const seen: string[] = []
  page.on('request', (req) => {
    const url = new URL(req.url())
    if (url.pathname === '/api/ea/history' && req.method() === 'GET') {
      seen.push(url.search)
    }
  })
  return seen
}

/** Counts history requests still on their way, so a spec can wait until the chat is idle. */
export function historyInFlight(page: Page): () => number {
  let open = 0
  const isHistory = (url: string) => new URL(url).pathname === '/api/ea/history'
  page.on('request', (req) => {
    open += isHistory(req.url()) ? 1 : 0
  })
  const done = (req: { url: () => string }) => {
    open -= isHistory(req.url()) ? 1 : 0
  }
  page.on('requestfinished', done)
  page.on('requestfailed', done)
  return () => open
}

export async function openEaPage(page: Page): Promise<Locator> {
  await page.route('**/api/ea/health', async (route) => route.fulfill({ json: READY }))
  await page.goto('/#ea')
  return page.getByRole('main').getByRole('region', { name: 'Transcript' })
}

/** Scrolls the chat to its top until the oldest turn shows, as a reader paging back does. */
export async function scrollToOldest(transcript: Locator, oldest: string): Promise<void> {
  await expect(async () => {
    await transcript.evaluate((el) => {
      el.scrollTo({ top: 0 })
    })
    await expect(transcript.getByText(oldest, { exact: true })).toBeVisible({ timeout: 1000 })
  }).toPass({ timeout: 20_000 })
}
