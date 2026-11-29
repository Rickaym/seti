import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { openSeedDb, type SeedDb } from './db.js'
import { paths } from './env.js'
import { expect } from './fixtures.js'

const EVERY_MARK_TITLE = 'Every mark on one agent, under a name long enough that it has to be cut short'

const sdk = (payload: Record<string, unknown>) =>
  JSON.stringify({ session_id: 'row-marks', uuid: randomUUID(), ...payload })

/** A TodoWrite call and its result, which leave one of two todos open. */
async function seedTodos(db: SeedDb, id: string, at: string): Promise<void> {
  const todos = [
    { content: 'Read', status: 'completed', activeForm: 'Reading' },
    { content: 'Write', status: 'pending', activeForm: 'Writing' },
  ]
  const content = [{ type: 'tool_use', id: 'todo-1', name: 'TodoWrite', input: { todos } }]
  await db.message(id, 'sdk', sdk({ type: 'system', subtype: 'init' }), at)
  await db.message(
    id,
    'sdk',
    sdk({
      type: 'assistant',
      parent_tool_use_id: null,
      message: { id: 'msg-1', type: 'message', role: 'assistant', model: 'fake', content, stop_reason: 'tool_use' },
    }),
    at,
  )
  await db.message(
    id,
    'sdk',
    sdk({
      type: 'user',
      parent_tool_use_id: null,
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'todo-1', content: 'ok' }] },
    }),
    at,
  )
}

/**
 * An idle agent carrying every trailing mark a row draws: a status line, unsandboxed, another
 * runtime, open todos and unseen, plus the pin. A second plain agent keeps the runtimes mixed.
 */
export async function seedEveryMark(): Promise<string> {
  const db = openSeedDb()
  const id = randomUUID()
  const at = new Date().toISOString()
  await db.idleTask(id, EVERY_MARK_TITLE, paths.checkout, at)
  await db.run(
    "UPDATE task SET pinned = true, unseen = true, sandbox = 0, runtime = 'codex', status_line = ? WHERE id = ?",
    'Waiting on CI for the pull request',
    id,
  )
  await seedTodos(db, id, at)
  await db.idleTask(randomUUID(), 'Plain neighbour', paths.checkout, at)
  await db.close()
  return id
}

interface Span {
  name: string
  left: number
  right: number
}

/** Every drawn mark on a row, left to right, and its Archive button; the empty slot is left out. */
async function rowSpans(page: Page, id: string): Promise<{ marks: Span[]; archive: Span }> {
  const wrapper = page.getByRole('main').locator(`[data-task-id="${id}"]`).locator('..')
  return wrapper.evaluate((element) => {
    const span = (node: Element, name: string) => {
      const box = node.getBoundingClientRect()
      return { name, left: box.left, right: box.right }
    }
    const row = element.querySelector(':scope > [data-task-id] > button')
    const archive = element.querySelector('button[aria-label^="Archive"]')
    if (row === null || archive === null) {
      throw new Error('The row or its Archive button is missing')
    }
    const marks = [...row.children]
      .filter((node) => !(node.getAttribute('aria-hidden') === 'true' && node.childElementCount === 0))
      .filter((node) => node.getBoundingClientRect().width > 1)
      .map((node) => span(node, node.getAttribute('aria-label') ?? node.textContent))
    return { marks, archive: span(archive, 'Archive') }
  })
}

/** Archive shows and overlaps none of the row's marks, the name included. */
export async function expectArchiveClear(page: Page, id: string, mode: string): Promise<void> {
  const { marks, archive } = await rowSpans(page, id)
  expect(archive.right - archive.left, `${mode}: Archive has a size`).toBeGreaterThan(0)
  for (const mark of marks) {
    const overlap = Math.min(mark.right, archive.right) - Math.max(mark.left, archive.left)
    expect(overlap, `${mode}: Archive covers "${mark.name}"`).toBeLessThanOrEqual(0)
  }
}

/** Where each mark sits, to show that showing Archive moves nothing. */
export async function markPlaces(page: Page, id: string): Promise<Span[]> {
  return (await rowSpans(page, id)).marks
}
