import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { expect, type Page } from '@playwright/test'
import { seedDiffAgent } from './calm-diff.js'
import { openSeedDb } from './db.js'

const SESSION = 'turn-edits-session'

/** What the seeded chat says, so a spec can find its turns. */
export const TURN_EDITS = {
  prompt: 'Page the orders route through a cursor and add its test.',
  reply: 'The route reads a cursor now, and a test covers the first page.',
  next: 'Does the old page parameter still work?',
  answer: 'Yes, for one more release.',
} as const

const sdk = (payload: Record<string, unknown>) => ({ session_id: SESSION, uuid: randomUUID(), ...payload })

const call = (id: string, name: string, input: Record<string, unknown>) =>
  sdk({
    type: 'assistant',
    parent_tool_use_id: null,
    message: {
      id: randomUUID(),
      type: 'message',
      role: 'assistant',
      model: 'claude',
      content: [{ type: 'tool_use', id, name, input }],
    },
  })

const said = (text: string) =>
  sdk({
    type: 'assistant',
    parent_tool_use_id: null,
    message: {
      id: randomUUID(),
      type: 'message',
      role: 'assistant',
      model: 'claude',
      content: [{ type: 'text', text }],
    },
  })

const result = (id: string, report: Record<string, unknown>) =>
  sdk({
    type: 'user',
    parent_tool_use_id: null,
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'Done.' }] },
    tool_use_result: report,
  })

const end = (text: string) =>
  sdk({
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: text,
    duration_ms: 64_000,
    num_turns: 4,
    total_cost_usd: 0,
    seti_turn_cost_usd: 0.29,
  })

const stepLimit = () =>
  sdk({
    type: 'result',
    subtype: 'error_max_turns',
    is_error: true,
    duration_ms: 252_000,
    num_turns: 31,
    total_cost_usd: 0,
    seti_turn_cost_usd: 1.23,
  })

const TEST_FILE = "import { describe } from 'vitest'\ndescribe('GET /orders')\n"

/** A turn that edits the orders route and creates its test, then a turn that edits nothing. */
function rows(api: string, failed: boolean): [string, unknown][] {
  const route = path.join(api, 'src/routes/orders.ts')
  const test = path.join(api, 'test/orders.test.ts')
  const patch = [
    {
      oldStart: 6,
      oldLines: 3,
      newStart: 6,
      newLines: 3,
      lines: [
        " ordersRoute.get('/', async (c) => {",
        "-  const page = Number(c.req.query('page') ?? 1)",
        '-  const rows = await listOrders({ offset: (page - 1) * 50, limit: 50 })',
        '+  const query = pageQuery.parse(c.req.query())',
        '+  const rows = await listOrders(cursorOf(query))',
      ],
    },
  ]
  return [
    ['prompt', { text: TURN_EDITS.prompt }],
    ['sdk', call('toolu_te_edit', 'Edit', { file_path: route, old_string: 'page', new_string: 'query' })],
    ['sdk', result('toolu_te_edit', { filePath: route, structuredPatch: patch })],
    ['sdk', call('toolu_te_write', 'Write', { file_path: test, content: TEST_FILE })],
    ['sdk', result('toolu_te_write', { type: 'create', filePath: test, content: TEST_FILE, structuredPatch: [] })],
    ['sdk', said(TURN_EDITS.reply)],
    ['sdk', failed ? stepLimit() : end(TURN_EDITS.reply)],
    ['prompt', { text: TURN_EDITS.next }],
    ['sdk', said(TURN_EDITS.answer)],
    ['sdk', end(TURN_EDITS.answer)],
  ]
}

/** The Diff tab's agent with a chat whose first turn, ended or `failed`, edited two of its files. */
export async function seedTurnEdits(failed = false): Promise<{ id: string; title: string }> {
  const { id, title, dir } = await seedDiffAgent()
  const db = openSeedDb()
  const start = Date.now() - 5 * 60_000
  for (const [index, [kind, payload]] of rows(path.join(dir, 'api'), failed).entries()) {
    await db.message(id, kind, JSON.stringify(payload), new Date(start + index * 2000).toISOString())
  }
  await db.close()
  return { id, title }
}

/** The one quiet line a turn that edited files ends with. */
export const editsLine = (page: Page) =>
  page.getByRole('main').getByRole('region', { name: 'Transcript' }).getByTestId('turn-edits')

/** One file in the opened line's list, by the path it shows. */
export const editedFile = (page: Page, file: string) =>
  editsLine(page)
    .getByRole('list', { name: 'Edited files' })
    .getByRole('button', { name: new RegExp(`^${file.replaceAll('.', '\\.')},`, 'u') })

/** The line's toggle, which holds its words and opens its files. */
export const editsToggle = (page: Page) => editsLine(page).getByRole('button', { expanded: false })

/** The edits line stays one row tall, its Diff button inside it, its count and `lead` never cut. */
export async function expectOneLine(page: Page, lead?: string): Promise<void> {
  const toggle = editsToggle(page)
  const fit = await toggle.evaluate((el, words) => {
    const row = el.parentElement
    const diff = row?.lastElementChild
    const label = el.querySelector<HTMLElement>('svg + span')
    const outcome = [...el.querySelectorAll('span')].find((span) => span.textContent === words)?.parentElement
    const box = row?.getBoundingClientRect()
    const whole = (part: Element | null | undefined) =>
      part !== null && part !== undefined && part.scrollWidth <= part.clientWidth
    return {
      tall: (box?.height ?? 0) <= Number.parseFloat(getComputedStyle(el).minHeight) + 0.5,
      inside: (diff?.getBoundingClientRect().right ?? Infinity) <= (box?.right ?? 0) + 0.5,
      whole: whole(label) && (words === null || whole(outcome)),
    }
  }, lead ?? null)
  expect(fit, 'one row, the Diff button inside it, the file count and outcome whole').toEqual({
    tall: true,
    inside: true,
    whole: true,
  })
}
