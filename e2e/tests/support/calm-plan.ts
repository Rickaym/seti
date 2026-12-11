import { randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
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

/** How many steps the long plan has, and how many of them are done; the next one is under way. */
export const LONG_PLAN = { steps: 150, done: 147 }

/** The long plan's count as the header words it: the steps done of all of them. */
export const LONG_COUNT = `${String(LONG_PLAN.done)} of ${String(LONG_PLAN.steps)}`
export const LONG_SHORT = `${String(LONG_PLAN.done)}/${String(LONG_PLAN.steps)}`

const stepText = (index: number) =>
  `Step ${String(index + 1)}: move the next module onto the shared retry helper and rerun its tests`

/** The step under way in the long plan. */
export const LONG_LEAD = stepText(LONG_PLAN.done)

function longPlan(): Todo[] {
  return Array.from({ length: LONG_PLAN.steps }, (_, index): Todo => {
    let status: Todo['status'] = 'pending'
    if (index < LONG_PLAN.done) {
      status = 'completed'
    } else if (index === LONG_PLAN.done) {
      status = 'in_progress'
    }
    const content = stepText(index)
    return { content, status, activeForm: content }
  })
}

const seeded = new Set<string>()

/** An agent in an agent colour that waits on a host request and follows a 150-step plan. */
export async function seedLongPlan(title?: string): Promise<{ taskId: string; title: string }> {
  const change = { kind: 'allow_host', host: '*.fixtures.example.com', port: 443 }
  const made = await seedChangeRequest(change, 'Asks for access to *.fixtures.example.com:443')
  const db = openSeedDb()
  await seedPlan(db, made.taskId, longPlan())
  await db.run('UPDATE task SET color = ?, title = ? WHERE id = ?', '#e4a339', title ?? made.title, made.taskId)
  await db.close()
  seeded.add(made.taskId)
  return { taskId: made.taskId, title: title ?? made.title }
}

/** Drops the seeded agents' requests and waits, so nothing of them waits on later specs. */
export async function dropLongPlans(): Promise<void> {
  const db = openSeedDb()
  for (const id of seeded) {
    await db.run('DELETE FROM change_request WHERE task_id = ?', id)
    await db.run('UPDATE task SET blocked = NULL WHERE id = ?', id)
    seeded.delete(id)
  }
  await db.close()
}

/** The agent's header row, the plan's progress in it, and the list that progress opens. */
export const agentHeader = (page: Page) => page.getByRole('main').getByTestId('agent-header')
export const headerPlan = (page: Page) => agentHeader(page).getByTestId('header-plan')
export const planList = (page: Page) => page.getByRole('dialog', { name: 'Plan' })

/** The plan strip the Calm layout used to draw over the message box. */
export const oldPlanStrip = (page: Page) => page.getByRole('main').getByRole('region', { name: 'Todos' })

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

interface Part extends Box {
  name: string
}

/** The header row's box and the box of each item it draws, on the name side and among its tools. */
async function headerParts(page: Page): Promise<{ row: Box; parts: Part[] }> {
  return agentHeader(page).evaluate((node) => {
    const box = (el: Element) => {
      const rect = el.getBoundingClientRect()
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
    }
    const parts = [...node.querySelectorAll(':scope > [data-slot] > *')]
      .filter((el) => el.getBoundingClientRect().width > 0)
      .map((el) => ({ ...box(el), name: el.getAttribute('data-testid') ?? el.tagName.toLowerCase() }))
    return { row: box(node), parts }
  })
}

/** Nothing in the agent's header row draws over anything else, and all of it stays in the row. */
export async function expectHeaderApart(page: Page): Promise<void> {
  const { row, parts } = await headerParts(page)
  expect(parts.map((part) => part.name)).toContain('header-plan')
  for (const [index, part] of parts.entries()) {
    expect(part.x, part.name).toBeGreaterThanOrEqual(row.x - 0.5)
    expect(part.x + part.width, part.name).toBeLessThanOrEqual(row.x + row.width + 0.5)
    for (const other of parts.slice(index + 1)) {
      expect(overlaps(part, other), `${part.name} draws over ${other.name}`).toBe(false)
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
