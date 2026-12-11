import { randomUUID } from 'node:crypto'
import type { APIRequestContext, Locator, Page } from '@playwright/test'
import { seedChangeRequest } from './change-requests.js'
import { openSeedDb, type SeedDb } from './db.js'
import { expect } from './fixtures.js'

interface Todo {
  content: string
  status: 'pending' | 'in_progress' | 'completed'
  activeForm: string
}

const sdk = (payload: Record<string, unknown>) =>
  JSON.stringify({ session_id: 'calm-plan', uuid: randomUUID(), ...payload })

/** The agent's TodoWrite call with the whole plan, and its result. */
async function seedPlan(db: SeedDb, id: string, todos: readonly Todo[]): Promise<void> {
  const at = new Date().toISOString()
  const content = [{ type: 'tool_use', id: 'plan-1', name: 'TodoWrite', input: { todos } }]
  const message = {
    id: 'plan-msg',
    type: 'message',
    role: 'assistant',
    model: 'fake',
    content,
    stop_reason: 'tool_use',
  }
  await db.message(id, 'sdk', sdk({ type: 'assistant', parent_tool_use_id: null, message }), at)
  const result = { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'plan-1', content: 'ok' }] }
  await db.message(id, 'sdk', sdk({ type: 'user', parent_tool_use_id: null, message: result }), at)
}

/** How many steps the long plan has, and how many of them are done. */
export const LONG_PLAN = { steps: 150, done: 147 }

function longPlan(): Todo[] {
  return Array.from({ length: LONG_PLAN.steps }, (_, index): Todo => {
    let status: Todo['status'] = 'pending'
    if (index < LONG_PLAN.done) {
      status = 'completed'
    } else if (index === LONG_PLAN.done) {
      status = 'in_progress'
    }
    const content = `Step ${String(index + 1)}: move the next module onto the shared retry helper and rerun its tests`
    return { content, status, activeForm: content }
  })
}

const seeded = new Set<string>()

/** An agent in an agent colour that waits on a host request and follows a 150-step plan. */
export async function seedLongPlan(): Promise<{ taskId: string; title: string }> {
  const change = { kind: 'allow_host', host: '*.fixtures.example.com', port: 443 }
  const { taskId, title } = await seedChangeRequest(change, 'Asks for access to *.fixtures.example.com:443')
  const db = openSeedDb()
  await seedPlan(db, taskId, longPlan())
  await db.run('UPDATE task SET color = ? WHERE id = ?', '#e4a339', taskId)
  await db.close()
  seeded.add(taskId)
  return { taskId, title }
}

/** Deletes the seeded agents and their requests, so nothing of them waits in later specs. */
export async function dropLongPlans(request: APIRequestContext): Promise<void> {
  const db = openSeedDb()
  for (const id of seeded) {
    await db.run('DELETE FROM change_request WHERE task_id = ?', id)
    expect((await request.delete(`/api/tasks/${id}`)).ok()).toBe(true)
    seeded.delete(id)
  }
  await db.close()
}

/** The plan line over the message box and the list it opens. */
export const planStrip = (page: Page) => page.getByRole('main').getByRole('region', { name: 'Todos' })
export const planList = (page: Page) => page.getByRole('dialog', { name: 'Plan' })

/** The pending request's card in the chat column. */
export const chatCard = (page: Page) =>
  page.getByRole('main').locator('[data-request-card]').filter({ hasText: '*.fixtures.example.com' }).first()

interface Box {
  x: number
  y: number
  width: number
  height: number
}

const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5

async function boxOf(locator: Locator): Promise<Box> {
  const box = await locator.boundingBox()
  expect(box).not.toBeNull()
  return box ?? { x: 0, y: 0, width: 0, height: 0 }
}

/** The strip's progress, its "N of M" and its step each sit apart inside the strip's width. */
export async function expectStripApart(page: Page): Promise<void> {
  const strip = await boxOf(planStrip(page))
  const parts = await Promise.all(
    ['plan-progress', 'plan-step', 'plan-lead'].map(async (id) => boxOf(planStrip(page).getByTestId(id))),
  )
  for (const [index, part] of parts.entries()) {
    expect(part.x).toBeGreaterThanOrEqual(strip.x - 0.5)
    expect(part.x + part.width).toBeLessThanOrEqual(strip.x + strip.width + 0.5)
    for (const other of parts.slice(index + 1)) {
      expect(overlaps(part, other), 'the plan strip draws its parts over each other').toBe(false)
    }
  }
}

/** What the page draws at the card's centre is the card, so nothing covers it. */
export async function expectUncovered(card: Locator): Promise<void> {
  await expect(card).toBeVisible()
  const top = await card.evaluate((node) => {
    const rect = node.getBoundingClientRect()
    const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + Math.min(rect.height / 2, 24))
    return hit !== null && node.contains(hit)
  })
  expect(top, 'something covers the request card').toBe(true)
}

/** How many framed elements (borders on top and left) lie from `inner` up to, but not, `outer`. */
export async function framesBetween(inner: Locator, outer: Locator): Promise<number> {
  const stop = await outer.elementHandle()
  return inner.evaluate((node, end) => {
    let count = 0
    for (let at: Element | null = node; at !== null && at !== end; at = at.parentElement) {
      const style = getComputedStyle(at)
      if (parseFloat(style.borderTopWidth) > 0 && parseFloat(style.borderLeftWidth) > 0) {
        count += 1
      }
    }
    return count
  }, stop)
}
