import type { APIRequestContext, Locator, Page } from '@playwright/test'
import type { Envelope, Task } from '@seti/shared'
import { FAIL_PROMPT } from './fake-claude.js'
import { expect, toasts, unique } from './fixtures.js'

/** The space kept between the stack and what lies under it, the gap between cards. */
export const GAP = 12

type Box = NonNullable<Awaited<ReturnType<Locator['boundingBox']>>>

export const stack = (page: Page): Locator => page.locator('[data-notice-stack]')
export const statusBar = (page: Page): Locator => page.getByRole('contentinfo')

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

/** The gap from the stack's bottom edge to the top of `below`, once the stack stands still. */
export async function gapAbove(page: Page, below: Locator): Promise<number> {
  let gap = Number.NaN
  await expect
    .poll(async () => {
      const [mine, under] = await Promise.all([boxOf(stack(page)), boxOf(below)])
      const next = Math.round(under.y - (mine.y + mine.height))
      const still = next === gap
      gap = next
      return still
    })
    .toBe(true)
  return gap
}

/** Expects the stack to sit the card gap above `below`, give or take a pixel or two. */
export async function expectSitsOn(page: Page, below: Locator): Promise<void> {
  expect(Math.abs((await gapAbove(page, below)) - GAP), 'the stack sits the card gap above').toBeLessThanOrEqual(2)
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
