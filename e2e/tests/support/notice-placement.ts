import type { APIRequestContext, Locator, Page } from '@playwright/test'
import type { Envelope, Task } from '@seti/shared'
import { FAIL_PROMPT } from './fake-claude.js'
import { expect, toasts, unique } from './fixtures.js'
import { statusBar } from './frame.js'

/** The space kept between the stack and what lies under it, the gap between cards. */
const GAP = 12

type Box = NonNullable<Awaited<ReturnType<Locator['boundingBox']>>>

const stack = (page: Page): Locator => page.locator('[data-notice-stack]')

async function boxOf(locator: Locator): Promise<Box> {
  const box = await locator.boundingBox()
  if (box === null) {
    throw new Error('the element is not on screen')
  }
  return box
}

/** Starts an agent whose turn fails, and waits for its failure in the stack; returns its id. */
export async function failureShows(page: Page, request: APIRequestContext): Promise<string> {
  const title = unique('Placed')
  const response = await request.post('/api/tasks', {
    data: { title, prompt: `Please ${FAIL_PROMPT} rate limit reached ${title}`, sandbox: false },
  })
  expect(response.ok(), 'POST /api/tasks').toBe(true)
  const { id } = ((await response.json()) as Envelope<Task>).data
  await expect(toasts(page).filter({ hasText: title })).toBeVisible()
  return id
}

/** The gap from the stack's bottom edge to the top of `below`. */
export async function gapAbove(page: Page, below: Locator): Promise<number> {
  const [mine, under] = await Promise.all([boxOf(stack(page)), boxOf(below)])
  return Math.round(under.y - (mine.y + mine.height))
}

/** Expects the stack to settle the card gap above `below`, give or take a pixel or two. */
export async function expectSitsOn(page: Page, below: Locator): Promise<void> {
  await expect
    .poll(async () => Math.abs((await gapAbove(page, below)) - GAP), { message: 'the stack sits the card gap above' })
    .toBeLessThanOrEqual(2)
}

/** Expects the stack to settle the card gap above the main area's bottom edge. */
export async function expectSitsLow(page: Page): Promise<void> {
  const main = page.getByRole('main')
  await expect
    .poll(
      async () => {
        const [mine, area] = await Promise.all([boxOf(stack(page)), boxOf(main)])
        return Math.abs(Math.round(area.y + area.height - (mine.y + mine.height)) - GAP)
      },
      { message: 'the stack sits the card gap above the bottom of the page' },
    )
    .toBeLessThanOrEqual(2)
}

/** Expects a stack too tall for its room to scroll inside the main area instead of leaving it. */
export async function expectScrollsInMain(page: Page): Promise<void> {
  await expect
    .poll(async () => stack(page).evaluate((el) => el.scrollHeight > el.clientHeight + 1), {
      message: 'the stack scrolls in the room it has',
    })
    .toBe(true)
  const [mine, area] = await Promise.all([boxOf(stack(page)), boxOf(page.getByRole('main'))])
  expect(mine.y, 'the stack stays below the top of the main area').toBeGreaterThanOrEqual(area.y)
  expect(mine.y + mine.height, 'the stack stays above the bottom of the main area').toBeLessThanOrEqual(
    area.y + area.height,
  )
}

/** Whether two boxes share any area. */
function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

/** Expects the stack to cover no composer, call controls or the status bar. */
export async function expectCoversNothing(page: Page): Promise<void> {
  const mine = await boxOf(stack(page))
  const others = [...(await page.locator('[data-composer], [data-call-controls]').all()), statusBar(page)]
  for (const other of others) {
    const box = (await other.isVisible()) ? await other.boundingBox() : null
    if (box !== null && box.width > 0 && box.height > 0) {
      expect(overlaps(mine, box), 'the stack covers a composer, a call or the status bar').toBe(false)
    }
  }
}
