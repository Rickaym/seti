import { randomUUID } from 'node:crypto'
import type { APIRequestContext, Locator, Page } from '@playwright/test'
import { openSeedDb } from './db.js'
import { paths } from './env.js'
import { apiData, expect } from './fixtures.js'
import { expectTranscriptAtRest } from './phone-layout.js'
import { BENIGN_COMMAND, commandAgent } from './request-notices.js'

/** One line of the phone's notification layer: a 44 px row, give or take its border. */
const LINE_PX = 48

/** The steps `seedReader` writes after its prompt. */
const READER_STEPS = 40

type Box = NonNullable<Awaited<ReturnType<Locator['boundingBox']>>>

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
    session_id: 'notices-phone',
    uuid: randomUUID(),
  })

/** An idle agent with a transcript several screens long; returns its id. */
export async function seedReader(title: string): Promise<string> {
  const db = openSeedDb()
  const id = randomUUID()
  const at = new Date().toISOString()
  await db.idleTask(id, title, paths.checkout, at)
  await db.message(id, 'prompt', JSON.stringify({ text: `Start ${title}.` }), at)
  for (let step = 0; step < READER_STEPS; step++) {
    await db.message(id, 'sdk', assistant(`Step ${String(step)}: read the logs and wrote a note.`), at)
  }
  await db.close()
  return id
}

/** Starts `count` agents whose Bash calls wait on the user; returns their ids. */
export async function askers(request: APIRequestContext, count: number): Promise<string[]> {
  const ids: string[] = []
  for (let n = 0; n < count; n++) {
    ids.push((await commandAgent(request, `Asker ${String(n + 1)}`, BENIGN_COMMAND)).id)
  }
  return ids
}

/** Denies every tool call and dismisses every question of the agents, as answering elsewhere does. */
export async function settle(request: APIRequestContext, ids: readonly string[]): Promise<void> {
  const pending = await apiData<{ permissions: Waiting[]; questions: Waiting[] }>(request, '/requests')
  for (const call of pending.permissions.filter((each) => ids.includes(each.task_id))) {
    const response = await request.post(`/api/tasks/${call.task_id}/permission-requests/${call.id}`, {
      data: { decision: 'deny', scope: 'agent' },
    })
    expect(response.ok(), 'POST permission-requests').toBe(true)
  }
  const asked = pending.questions.filter((each) => ids.includes(each.task_id))
  if (asked.length > 0) {
    const items = asked.map((question) => ({ action: 'dismiss', id: question.id }))
    expect((await request.post('/api/questions/answers', { data: { items } })).ok()).toBe(true)
  }
}

interface Waiting {
  id: string
  task_id: string
}

/** Everything of the notification layer on the page itself, outside a sheet the user opened. */
const LAYER = '[data-notice], [data-notice-bar], [data-notice-chip], [data-notice-stack] > button'

/** The boxes of the notification layer outside any dialog. */
async function layerBoxes(page: Page): Promise<Box[]> {
  return page.evaluate((selector) => {
    return [...document.querySelectorAll(selector)]
      .filter((el) => el.closest('[role="dialog"]') === null)
      .map((el) => el.getBoundingClientRect())
      .filter((box) => box.width > 0 && box.height > 0)
      .map((box) => ({ x: box.x, y: box.y, width: box.width, height: box.height }))
  }, LAYER)
}

/**
 * The tallest stretch of the screen the layer covers at its top edge and at its bottom edge, each
 * measured from the first box to the last on that half.
 */
async function layerSpans(page: Page): Promise<{ top: number; bottom: number }> {
  const boxes = await layerBoxes(page)
  const middle = (page.viewportSize()?.height ?? 800) / 2
  const span = (half: Box[]) =>
    half.length === 0 ? 0 : Math.max(...half.map((box) => box.y + box.height)) - Math.min(...half.map((box) => box.y))
  return {
    top: Math.round(span(boxes.filter((box) => box.y + box.height / 2 < middle))),
    bottom: Math.round(span(boxes.filter((box) => box.y + box.height / 2 >= middle))),
  }
}

/** Expects the layer to cover at most one line at each edge of the screen. */
export async function expectOneLine(page: Page, what: string): Promise<void> {
  const spans = await layerSpans(page)
  expect(spans.top, `${what}: the notifications at the top`).toBeLessThanOrEqual(LINE_PX)
  expect(spans.bottom, `${what}: the notifications at the bottom`).toBeLessThanOrEqual(LINE_PX)
}

const composer = (page: Page): Locator => page.locator('[data-composer]').first()
export const bar = (page: Page): Locator => page.locator('[data-notice-bar]')

/** The reply box's box, rounded to whole pixels. */
export async function replyBox(page: Page): Promise<Box> {
  const box = await composer(page).boundingBox()
  expect(box, 'the reply box shows').not.toBeNull()
  const { x, y, width, height } = box ?? { x: 0, y: 0, width: 0, height: 0 }
  return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) }
}

/** The transcript's scroll offset. */
export async function transcriptScroll(page: Page): Promise<number> {
  return page.evaluate(() => {
    const region = document.querySelector('[aria-label="Transcript"]')
    const all = region === null ? [] : [region, ...region.querySelectorAll('*')]
    const el = all.find((e) => e.scrollHeight > e.clientHeight + 4 && getComputedStyle(e).overflowY !== 'visible')
    return el === undefined ? -1 : Math.round(el.scrollTop)
  })
}

/** Waits until the reader's last row shows and the transcript rests on it. */
export async function readerAtRest(page: Page): Promise<void> {
  const transcript = page.getByRole('region', { name: 'Transcript' })
  const last = `Step ${String(READER_STEPS - 1)}: read the logs and wrote a note.`
  await expect(transcript.getByText(last)).toBeVisible()
  await expectTranscriptAtRest(transcript)
}

/** Scrolls the transcript to its middle, as someone reading back does, and lets it see the scroll. */
export async function scrollToMiddle(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const el = document.querySelector('[aria-label="Transcript"]')
    if (el instanceof HTMLElement) {
      el.scrollTop = Math.round((el.scrollHeight - el.clientHeight) / 2)
    }
    await new Promise((done) => {
      requestAnimationFrame(() => requestAnimationFrame(done))
    })
  })
}

/** Stands in for the on-screen keyboard: the viewport loses 45 percent of its height. */
export async function keyboard(page: Page, open: boolean, full: { width: number; height: number }): Promise<void> {
  await page.setViewportSize(open ? { width: full.width, height: Math.round(full.height * 0.55) } : full)
}

/** Whether two boxes share any area. */
function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

/** Seeds `count` idle agents and archives each from its row, a burst of Archived notices. */
export async function archiveBurst(page: Page, count: number): Promise<string[]> {
  const db = openSeedDb()
  const seeded: { id: string; title: string }[] = []
  for (let n = 0; n < count; n++) {
    const id = randomUUID()
    const title = `Burst ${String(n + 1)} ${id.slice(0, 6)}`
    await db.idleTask(id, title, paths.checkout, new Date().toISOString())
    seeded.push({ id, title })
  }
  await db.close()
  await page.goto('/#agents')
  const main = page.getByRole('main')
  await main.getByRole('button', { name: 'More list actions' }).tap()
  await page.getByRole('menuitemcheckbox', { name: 'Archive agents' }).tap()
  for (const { title } of seeded) {
    await main.getByRole('button', { name: `Archive ${title}`, exact: true }).tap()
  }
  return seeded.map(({ id }) => id)
}

/** The sheet of full notification cards, open once the bar or the count was tapped. */
export const sheet = (page: Page): Locator => page.getByRole('dialog', { name: 'Notifications' })

/** Opens the sheet from the bar. */
export async function openSheet(page: Page): Promise<Locator> {
  await bar(page)
    .getByRole('button', { name: /^Notifications: / })
    .tap()
  await expect(sheet(page)).toBeVisible()
  return sheet(page)
}

/** The count that stands in for the bar while the keyboard is up. */
export const chip = (page: Page): Locator => page.locator('[data-notice-chip]')

/** The top line: a passing notice or the newest failure. */
export const topLine = (page: Page): Locator => page.locator('[data-notice-line]:not([data-leaving])')

/** Expects none of the layer's boxes to share area with what `others` match. */
export async function expectClearOf(page: Page, others: string, what: string): Promise<void> {
  const boxes = await layerBoxes(page)
  for (const other of await page.locator(others).all()) {
    const box = (await other.isVisible()) ? await other.boundingBox() : null
    for (const mine of box === null ? [] : boxes) {
      expect(overlaps(mine, box ?? mine), `the notifications cover ${what}`).toBe(false)
    }
  }
}
