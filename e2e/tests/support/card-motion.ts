import { randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { openSeedDb } from './db.js'
import { paths } from './env.js'
import { expect, unique } from './fixtures.js'

const ROWS = 30

/** An idle agent with a long chat and two host requests waiting under it, the first one first. */
export async function seedTwoCards(): Promise<string> {
  const db = openSeedDb()
  const taskId = randomUUID()
  const start = Date.now() - 60 * 60_000
  const at = (minute: number) => new Date(start + minute * 60_000).toISOString()
  await db.idleTask(taskId, unique('Motion agent'), paths.checkout, at(0))
  await db.run(`UPDATE task SET input_mode = 'queue', blocked = ? WHERE id = ?`, 'Asks for access', taskId)
  for (let row = 1; row <= ROWS; row++) {
    const text = `Motion row ${String(row)}. A line long enough to wrap once or twice in the reading column.`
    await db.message(taskId, 'prompt', JSON.stringify({ text }), at(row))
  }
  const expires = new Date(Date.now() + 24 * 60 * 60_000).toISOString()
  for (const [index, host] of ['first.motion.example.com', 'second.motion.example.com'].entries()) {
    const change = JSON.stringify({ kind: 'allow_host', host, port: 443 })
    await db.run(
      `INSERT INTO change_request (id, task_id, change, change_key, reason, profile_id, state, created_at, expires_at)
        VALUES (?, ?, ?, ?, 'The tests reach it.', 'default', 'pending', ?, ?)`,
      randomUUID(),
      taskId,
      change,
      change,
      at(ROWS + 1 + index),
      expires,
    )
  }
  await db.close()
  return taskId
}

const transcript = (page: Page) => page.getByRole('main').getByRole('region', { name: 'Transcript' })

/** Every request card in the chat, a leaving one included, as the DOM holds them. */
export const cards = (page: Page) => page.getByRole('main').locator('[data-request-card]')

/** The Deny button of the first card, found in the DOM so a test can press it without scrolling. */
export const firstDeny = (page: Page): Locator => cards(page).first().locator('button', { hasText: 'Deny' })

/** How far the chat sits above its newest line. */
export const fromBottom = async (page: Page) =>
  transcript(page).evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight)

/** Opens the agent with both cards drawn. */
export async function openWithCards(page: Page, taskId: string): Promise<void> {
  await page.goto(`/#agents/${taskId}`)
  await expect(cards(page)).toHaveCount(2)
  await expect(cards(page).first()).toContainText('first.motion.example.com')
}

/** Scrolls the chat to its newest line and waits for it to settle there. */
export async function toBottom(page: Page): Promise<void> {
  await transcript(page).evaluate((el) => {
    el.scrollTo({ top: el.scrollHeight, behavior: 'instant' })
  })
  await expect.poll(async () => fromBottom(page)).toBeLessThanOrEqual(2)
}

/**
 * Scrolls up so the first card's top shows, far enough from the bottom that the card can fold
 * away without the chat having to move; returns the row the reader looks at and where it sits.
 */
export async function readUp(page: Page): Promise<{ row: Locator; top: number }> {
  const id = await transcript(page).evaluate((el) => {
    const card = el.querySelector('[data-request-card]')
    const height = card === null ? 0 : card.getBoundingClientRect().height
    el.scrollTo({ top: el.scrollHeight - el.clientHeight - height - 240, behavior: 'instant' })
    const view = el.getBoundingClientRect()
    const rows = [...el.querySelectorAll<HTMLElement>('[data-message-id]')]
    const seen = rows.filter((row) => {
      const rect = row.getBoundingClientRect()
      return rect.top >= view.top && rect.bottom <= view.bottom
    })
    return seen.at(-1)?.dataset.messageId ?? ''
  })
  expect(id).not.toBe('')
  const row = transcript(page).locator(`[data-message-id="${id}"]`)
  return { row, top: await topOf(row) }
}

export const topOf = async (row: Locator) => row.evaluate((el) => el.getBoundingClientRect().top)

/** Records whether any card ever drew as leaving, for the reduced motion check. */
export async function watchLeaving(page: Page): Promise<() => Promise<boolean>> {
  await page.evaluate(() => {
    const seen = { leaving: false }
    Object.assign(window, { seenLeaving: seen })
    new MutationObserver(() => {
      seen.leaving ||= document.querySelector('[data-leaving]') !== null
    }).observe(document.body, { subtree: true, childList: true, attributes: true })
  })
  return async () =>
    page.evaluate(() => (window as unknown as { seenLeaving: { leaving: boolean } }).seenLeaving.leaving)
}
