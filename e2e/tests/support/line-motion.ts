import { randomUUID } from 'node:crypto'
import { expect, type Page } from '@playwright/test'
import { openSeedDb } from './db.js'
import { paths } from './env.js'

/** One text a changing line showed while it was retyped, with where it was and its box then. */
export interface LineFrame {
  text: string
  /** The agent whose row holds the line; null for a line outside the agent list. */
  task: string | null
  /** The line's height, and the row's when it is in one, which retyping must not change. */
  height: number
  rowHeight: number | null
  /** The thin caret showed behind the text. */
  caret: boolean
}

/** Seeds a running agent with no session, so its status line changes only when a test sets it. */
export async function runningAgent(title: string, line: string): Promise<string> {
  const db = openSeedDb()
  const id = randomUUID()
  await db.idleTask(id, title, paths.checkout, { at: new Date().toISOString(), status: 'running' })
  await db.run(`UPDATE task SET status_line = ? WHERE id = ?`, line, id)
  await db.close()
  return id
}

/** Sets the agent's status line, or its title, as the next poll of the list will read it. */
export async function updateAgent(id: string, column: 'status_line' | 'title', value: string): Promise<void> {
  const db = openSeedDb()
  await db.run(`UPDATE task SET ${column} = ? WHERE id = ?`, value, id)
  await db.close()
}

/** Records every text a retyping line shows, from the first paint on, and the most at once. */
export async function watchLineFrames(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const frames: unknown[] = []
    const state = { most: 0 }
    Reflect.set(window, '__lineFrames', frames)
    Reflect.set(window, '__lineMost', state)
    const note = (typing: Element) => {
      const line = typing.parentElement?.parentElement
      const row = typing.closest('[data-task-id]')
      frames.push({
        text: typing.textContent,
        task: row?.getAttribute('data-task-id') ?? null,
        height: line?.getBoundingClientRect().height ?? 0,
        rowHeight: row === null ? null : row.getBoundingClientRect().height,
        caret: typing.querySelector('[data-line-caret]') !== null,
      })
    }
    new MutationObserver((records) => {
      const touched = new Set<Element>()
      for (const record of records) {
        const target = record.target instanceof Element ? record.target : record.target.parentElement
        const typing = target?.closest('[data-line-typing]')
        if (typing !== null && typing !== undefined) {
          touched.add(typing)
        }
        record.addedNodes.forEach((node) => {
          if (node instanceof Element) {
            node.querySelectorAll('[data-line-typing]').forEach((each) => touched.add(each))
            if (node.matches('[data-line-typing]')) {
              touched.add(node)
            }
          }
        })
      }
      touched.forEach(note)
      state.most = Math.max(state.most, document.querySelectorAll('[data-line-typing]').length)
    }).observe(document, { subtree: true, childList: true, characterData: true })
  })
}

const STEP_MS = 10
const NEXT_POLL_MS = 5000

/**
 * Asks for the list's next poll with the page's clock stopped, then moves the clock a step at a
 * time until no line retypes, so every step is drawn however slowly the machine paints.
 */
export async function stepRetyping(page: Page, lines: number): Promise<void> {
  let answer = () => undefined
  const polled = new Promise<undefined>((resolve) => {
    answer = () => {
      resolve(undefined)
    }
  })
  const list = (url: URL) => url.pathname === '/api/tasks'
  await page.route(list, async (route) => {
    await polled
    await route.continue()
  })
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000))
  await page.clock.runFor(NEXT_POLL_MS)
  answer()
  await expect(page.locator('[data-line-typing]')).toHaveCount(lines)
  while ((await lineAnimations(page)) > 0) {
    await page.clock.runFor(STEP_MS)
  }
  await page.unroute(list)
  await page.clock.resume()
}

/** The frames recorded since the last call, which clears them. */
export async function takeLineFrames(page: Page): Promise<LineFrame[]> {
  return page.evaluate(() => (Reflect.get(window, '__lineFrames') as LineFrame[]).splice(0))
}

/** The most lines that retyped at once since the page loaded. */
export async function mostRetyping(page: Page): Promise<number> {
  return page.evaluate(() => (Reflect.get(window, '__lineMost') as { most: number }).most)
}

/** Lines retyping now. */
export async function lineAnimations(page: Page): Promise<number> {
  return page.locator('[data-line-typing]').count()
}

/** The texts one line showed, in order, with repeats in a row dropped. */
export const textsOf = (frames: readonly LineFrame[], inRow: boolean): string[] =>
  frames
    .filter((frame) => (frame.task !== null) === inRow)
    .map((frame) => frame.text)
    .filter((text, n, all) => n === 0 || all[n - 1] !== text)
