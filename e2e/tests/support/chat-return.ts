import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { openSeedDb } from './db.js'
import { expect } from './fixtures.js'

/** Rows the agent writes while the user is away: enough to replay in several bursts. */
export const MISSED_ROWS = 300

const assistant = (text: string) =>
  JSON.stringify({
    type: 'assistant',
    message: {
      id: randomUUID(),
      type: 'message',
      role: 'assistant',
      model: 'claude',
      content: [{ type: 'text', text }],
    },
    parent_tool_use_id: null,
    session_id: 'return-session',
    uuid: randomUUID(),
  })

/** Appends `count` rows to the agent's transcript; resolves with the text of the last one. */
export async function addMissedRows(taskId: string, count = MISSED_ROWS): Promise<string> {
  const db = openSeedDb()
  const at = new Date().toISOString()
  let last = ''
  for (let index = 1; index <= count; index += 1) {
    last = `Missed step ${String(index)} of ${String(count)} for ${taskId.slice(0, 8)}.`
    await db.message(taskId, 'sdk', assistant(last), at)
  }
  await db.close()
  return last
}

/** One painted frame of the open transcript: its rows and where it is scrolled. */
interface Frame {
  rows: number
  top: number
  bottom: number
}

const MAIN_TRANSCRIPT = 'main section[aria-label="Transcript"]'

/** Starts recording every painted frame of the transcript in `main`, until `frames` reads them. */
export async function recordFrames(page: Page): Promise<() => Promise<Frame[]>> {
  await page.evaluate((selector) => {
    const frames: { rows: number; top: number; bottom: number }[] = []
    Reflect.set(window, 'returnFrames', frames)
    const sample = () => {
      const el = document.querySelector<HTMLElement>(selector)
      if (el !== null) {
        const rows = el.querySelectorAll('[data-message-id]').length
        frames.push({ rows, top: el.scrollTop, bottom: el.scrollHeight - el.clientHeight })
      }
      requestAnimationFrame(sample)
    }
    requestAnimationFrame(sample)
  }, MAIN_TRANSCRIPT)
  return async () => page.evaluate(() => Reflect.get(window, 'returnFrames') as Frame[])
}

/** Rows the transcript in `main` shows now. */
export const shownRows = async (page: Page) => page.locator(MAIN_TRANSCRIPT).locator('[data-message-id]').count()

/**
 * The missed rows arrived in one painted frame, already at the bottom: no frame shows part of
 * them, and none shows the full transcript anywhere but at its newest row.
 */
export function expectOneStep(frames: readonly Frame[], before: number, after: number): void {
  const partial = frames.filter((frame) => frame.rows > before && frame.rows < after)
  expect(
    partial.map((frame) => frame.rows),
    'frames that showed part of the missed rows',
  ).toEqual([])
  const full = frames.filter((frame) => frame.rows === after)
  expect(full.length, 'frames that showed every row').toBeGreaterThan(0)
  const away = full.filter((frame) => frame.bottom - frame.top > 2)
  expect(away, 'frames with every row that were not at the bottom').toEqual([])
}

/** The page goes to the background, as a phone does, and its live streams park until it returns. */
export async function hidePage(page: Page): Promise<void> {
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true })
    document.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new Event('offline'))
  })
}

/** The page comes back to the foreground. */
export async function showPage(page: Page): Promise<void> {
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false })
    document.dispatchEvent(new Event('visibilitychange'))
  })
}
