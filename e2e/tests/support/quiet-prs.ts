import { randomInt } from 'node:crypto'
import type { Page, Request } from '@playwright/test'
import { seedIdleAgent } from './agent-chrome.js'
import { openSeedDb } from './db.js'
import { unique } from './fixtures.js'

const DAY_MS = 86_400_000

/** An idle agent whose open PR saw nothing for `days` days, with its PR's number and URL. */
export async function seedQuietAgent(prefix: string, days = 4) {
  const title = unique(prefix)
  const id = await seedIdleAgent(title)
  const number = randomInt(1000, 10_000)
  const url = `https://github.com/e2e/quiet/pull/${String(number)}`
  const since = new Date(Date.now() - days * DAY_MS - 3_600_000).toISOString()
  const snapshot = { state: 'open', conflicting: false, ci: null, review_ids: [], comment_ids: [], active_at: since }
  const db = openSeedDb()
  await db.run(`INSERT INTO task_pr (task_id, pr_url, linked_at, source) VALUES (?, ?, ?, 'user')`, id, url, since)
  await db.run(
    `INSERT INTO pr_watch (pr_url, snapshot, open, checked_at) VALUES (?, ?, 1, ?)`,
    url,
    JSON.stringify(snapshot),
    new Date().toISOString(),
  )
  await db.close()
  return { id, title, number, url }
}

/** Home's Forgotten group. */
export const forgotten = (page: Page) => page.getByRole('region', { name: 'Forgotten' })

/** The send of the next message to the agent, as the user's reply box sends one. */
export const messageSent = async (page: Page, id: string): Promise<Request> =>
  page.waitForRequest((request) => request.method() === 'POST' && request.url().endsWith(`/api/tasks/${id}/messages`))
