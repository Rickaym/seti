import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { openSeedDb, type SeedDb } from './db.js'
import { paths } from './env.js'
import { expect } from './fixtures.js'
import { agentList, calmFrame } from './frame.js'

const EVERY_MARK_TITLE = 'Every mark on one agent, under a name long enough that it has to be cut short'

const sdk = (payload: Record<string, unknown>) =>
  JSON.stringify({ session_id: 'row-marks', uuid: randomUUID(), ...payload })

/** A TodoWrite call and its result, which leave one of two todos open. */
export async function seedTodos(db: SeedDb, id: string, at: string): Promise<void> {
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
 * runtime, open todos and unseen, plus the pin. A plain agent beside it keeps the runtimes mixed
 * and, with the light hidden by a mod, has no trailing mark at all.
 */
export async function seedEveryMark(): Promise<{ id: string; plain: string }> {
  const db = openSeedDb()
  const id = randomUUID()
  const plain = randomUUID()
  const at = new Date().toISOString()
  await db.idleTask(id, EVERY_MARK_TITLE, paths.checkout, at)
  await db.run(
    "UPDATE task SET pinned = true, unseen = true, sandbox = 0, runtime = 'codex', status_line = ? WHERE id = ?",
    'Waiting on CI for the pull request',
    id,
  )
  await seedTodos(db, id, at)
  await db.idleTask(plain, 'Plain neighbour', paths.checkout, at)
  await db.close()
  return { id, plain }
}

interface Span {
  name: string
  left: number
  right: number
  hidden: boolean
}

interface RowLayout {
  marks: Span[]
  archive: Span
  /** Where the row's content ends: its right edge less its padding. */
  contentRight: number
  /** Where the row ends, padding included. */
  right: number
  /** The marks after the name, which fade together while Archive shows in Calm. */
  trailing: string[]
}

/** A Calm row's glyph, pin and name text, then the marks after the name, and its Archive. */
async function calmRowLayout(page: Page, id: string): Promise<RowLayout> {
  return agentList(page)
    .locator(`[data-task-id="${id}"]`)
    .evaluate((element) => {
      const faded = (node: Element) => {
        for (let at: Element | null = node; at !== null && element.contains(at); at = at.parentElement) {
          if (getComputedStyle(at).opacity === '0') {
            return true
          }
        }
        return false
      }
      const span = (node: Element, name: string, box: { left: number; right: number }) => ({
        name,
        left: box.left,
        right: box.right,
        hidden: faded(node),
      })
      const of = (node: Element) =>
        span(node, node.getAttribute('aria-label') ?? node.textContent, node.getBoundingClientRect())
      const row = element.querySelector('[data-row-nav]')
      const archive = element.querySelector('button[aria-label^="Archive"]')
      const title = element.querySelector('[data-row-title]')
      if (row === null || archive === null || title === null) {
        throw new Error('The row, its name or its Archive button is missing')
      }
      const text = document.createRange()
      text.selectNodeContents(title)
      const [named, box] = [text.getBoundingClientRect(), title.getBoundingClientRect()]
      const trailing = [...(title.nextElementSibling?.children ?? [])].filter(
        (node) => node.getBoundingClientRect().width > 1,
      )
      const marks = [
        ...[...row.querySelectorAll('[data-status-light], [aria-label="Pinned"]')].map(of),
        span(title, 'name', { left: named.left, right: Math.min(named.right, box.right) }),
        ...trailing.map(of),
      ]
      const { right } = row.getBoundingClientRect()
      const contentRight = right - Number.parseFloat(getComputedStyle(row).paddingRight)
      return { marks, archive: of(archive), contentRight, right, trailing: trailing.map((node) => of(node).name) }
    })
}

/** Every drawn item on a row, left to right, and its Archive button; empty slots are left out. */
async function rowLayout(page: Page, id: string): Promise<RowLayout> {
  if (calmFrame(page)) {
    return calmRowLayout(page, id)
  }
  const wrapper = page.getByRole('main').locator(`[data-task-id="${id}"]`).locator('..')
  return wrapper.evaluate((element) => {
    const span = (node: Element, name: string) => {
      const box = node.getBoundingClientRect()
      return { name, left: box.left, right: box.right, hidden: getComputedStyle(node).opacity === '0' }
    }
    const row = element.querySelector(':scope > [data-task-id] > button')
    const archive = element.querySelector('button[aria-label^="Archive"]')
    if (row === null || archive === null) {
      throw new Error('The row or its Archive button is missing')
    }
    const marks = [...row.children]
      .filter((node) => node.getBoundingClientRect().width > 1 && node.textContent + node.innerHTML !== '')
      .map((node) =>
        span(node, node.getAttribute('data-row-mark') ?? node.getAttribute('aria-label') ?? node.textContent),
      )
    const { right } = row.getBoundingClientRect()
    const contentRight = right - Number.parseFloat(getComputedStyle(row).paddingRight)
    return { marks, archive: span(archive, 'Archive'), contentRight, right, trailing: [] }
  })
}

const overlap = (a: Span, b: Span) => Math.min(a.right, b.right) - Math.max(a.left, b.left)

/** Archive shows and overlaps none of the row's visible marks, the name included. */
export async function expectArchiveClear(page: Page, id: string, mode: string): Promise<void> {
  const { marks, archive } = await rowLayout(page, id)
  expect(archive.right - archive.left, `${mode}: Archive has a size`).toBeGreaterThan(0)
  for (const mark of marks.filter((each) => !each.hidden)) {
    expect(overlap(mark, archive), `${mode}: Archive covers "${mark.name}"`).toBeLessThanOrEqual(0)
  }
}

/** Archive stands where the row's last mark was, that mark alone fades, and nothing is covered. */
export async function expectArchiveSwapped(page: Page, id: string, mode: string): Promise<void> {
  if (calmFrame(page)) {
    await expectArchiveOverTrailing(page, id, mode)
    return
  }
  const { marks, archive, contentRight } = await rowLayout(page, id)
  const hidden = marks.filter((mark) => mark.hidden)
  expect(
    hidden.map((mark) => mark.name),
    `${mode}: only the last mark fades`,
  ).toEqual([marks.at(-1)?.name])
  const [mark] = hidden
  expect(Math.abs(archive.left - (mark?.left ?? 0)), `${mode}: Archive starts where the mark did`).toBeLessThan(1)
  expect(Math.abs(archive.right - (mark?.right ?? 0)), `${mode}: Archive ends where the mark did`).toBeLessThan(1)
  expect(Math.abs(archive.right - contentRight), `${mode}: Archive sits at the row's end`).toBeLessThan(1)
  await expectArchiveClear(page, id, mode)
}

/** Calm: the marks after the name alone fade, and Archive stands over them at the row's end. */
async function expectArchiveOverTrailing(page: Page, id: string, mode: string): Promise<void> {
  const { marks, archive, contentRight, right, trailing } = await rowLayout(page, id)
  expect(trailing.length, `${mode}: the row has marks after its name`).toBeGreaterThan(0)
  expect(
    marks.filter((mark) => mark.hidden).map((mark) => mark.name),
    `${mode}: only the marks after the name fade`,
  ).toEqual(trailing)
  const first = marks.find((mark) => mark.name === trailing[0])
  expect(archive.left, `${mode}: Archive starts within the faded marks`).toBeGreaterThanOrEqual((first?.left ?? 0) - 1)
  expect(archive.right, `${mode}: Archive sits at the row's end`).toBeGreaterThanOrEqual(contentRight - 1)
  expect(archive.right, `${mode}: Archive stays inside the row`).toBeLessThanOrEqual(right)
  await expectArchiveClear(page, id, mode)
}

/** At rest the last mark sits at the row's content edge, with no gap beyond the padding. */
export async function expectFlushAtRest(page: Page, id: string, mode: string): Promise<void> {
  const { marks, contentRight } = await rowLayout(page, id)
  expect(
    marks.every((mark) => !mark.hidden),
    `${mode}: every mark shows at rest`,
  ).toBe(true)
  expect(Math.abs(contentRight - (marks.at(-1)?.right ?? 0)), `${mode}: no gap after the last mark`).toBeLessThan(1)
}

/** Where each mark sits, to show that showing Archive moves nothing. */
export async function markPlaces(page: Page, id: string): Promise<{ name: string; left: number }[]> {
  return (await rowLayout(page, id)).marks.map(({ name, left }) => ({ name, left }))
}
