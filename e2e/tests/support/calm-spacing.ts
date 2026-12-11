import { randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { openSeedDb } from './db.js'
import { paths } from './env.js'
import { expect } from './fixtures.js'

const SESSION = 'calm-spacing-session'

/** What the seeded chat of tool calls says, in transcript order. */
export const CALM_SPACING = {
  prompt: 'Make the orders list page through a cursor.',
  first: 'The route reads every order with an offset, so deep pages scan the whole table.',
  second: 'Three checks run at once to see what calls the old offset.',
  third: 'The cursor goes into the query and the route test runs again.',
  fourth: 'The test still fails on the second page, so a subagent reads the proxy logs.',
  next: 'Also keep the page parameter for one release.',
  last: 'The page parameter stays as a fallback.',
  failedCommand: 'pnpm test orders',
  subagent: 'Read the proxy logs',
  running: 'pnpm test --watch orders',
} as const

const sdk = (payload: Record<string, unknown>) => ({ session_id: SESSION, uuid: randomUUID(), ...payload })

const assistant = (content: unknown[]) =>
  sdk({
    type: 'assistant',
    parent_tool_use_id: null,
    message: { id: randomUUID(), type: 'message', role: 'assistant', model: 'claude', content },
  })

const text = (words: string) => assistant([{ type: 'text', text: words }])

const use = (id: string, name: string, input: Record<string, unknown>) => ({ type: 'tool_use', id, name, input })

const call = (id: string, name: string, input: Record<string, unknown>) => assistant([use(id, name, input)])

const result = (id: string, content: string, isError = false) =>
  sdk({
    type: 'user',
    parent_tool_use_id: null,
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }] },
  })

const turnEnd = () =>
  sdk({
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: CALM_SPACING.fourth,
    duration_ms: 42_000,
    num_turns: 9,
    total_cost_usd: 0,
  })

type Row = [string, unknown]

const read = (n: number, file: string): Row[] => [
  ['sdk', call(`toolu_space_read_${String(n)}`, 'Read', { file_path: `/work/api/${file}` })],
  ['sdk', result(`toolu_space_read_${String(n)}`, 'export const ordersRoute = new Hono()')],
]

/** Three calls the agent made at once, which share one message and never fold into a group. */
function parallel(): Row[] {
  const ids = ['toolu_space_grep', 'toolu_space_glob', 'toolu_space_ls']
  return [
    [
      'sdk',
      assistant([
        use('toolu_space_grep', 'Grep', { pattern: 'offset', path: '/work/api/src' }),
        use('toolu_space_glob', 'Glob', { pattern: 'src/**/*.test.ts' }),
        use('toolu_space_ls', 'Bash', { command: 'git log --oneline -3', description: 'Recent commits' }),
      ]),
    ],
    ...ids.map((id): Row => ['sdk', result(id, 'src/db/orders.ts:31: offset')]),
  ]
}

function rows(): Row[] {
  return [
    ['prompt', { text: CALM_SPACING.prompt }],
    ['sdk', text(CALM_SPACING.first)],
    ...read(0, 'src/routes/orders.ts'),
    ['sdk', text(CALM_SPACING.second)],
    ...parallel(),
    ...read(1, 'src/db/orders.ts'),
    ...read(2, 'test/orders.test.ts'),
    ...read(3, 'src/jobs/export.ts'),
    ['sdk', text(CALM_SPACING.third)],
    [
      'sdk',
      call('toolu_space_edit', 'Edit', {
        file_path: '/work/api/src/db/orders.ts',
        old_string: '  const rows = await listOrders({ offset })',
        new_string: '  const rows = await listOrders(cursorOf(query))\n  const next = encodeCursor(rows.at(-1))',
      }),
    ],
    ['sdk', result('toolu_space_edit', 'The file has been updated.')],
    ['sdk', call('toolu_space_fail', 'Bash', { command: CALM_SPACING.failedCommand })],
    ['sdk', result('toolu_space_fail', 'Exit code 1\nFAIL test/orders.test.ts > keeps page=2 working', true)],
    [
      'sdk',
      call('toolu_space_agent', 'Agent', {
        description: CALM_SPACING.subagent,
        subagent_type: 'general-purpose',
        prompt: 'Read the logs.',
      }),
    ],
    ['sdk', result('toolu_space_agent', 'The proxy times out after 10 s.')],
    ['sdk', text(CALM_SPACING.fourth)],
    ['sdk', turnEnd()],
    ['prompt', { text: CALM_SPACING.next }],
    ['sdk', text(CALM_SPACING.last)],
  ]
}

async function seed(title: string, status: string, chat: Row[]): Promise<string> {
  const db = openSeedDb()
  const id = randomUUID()
  const start = Date.now() - 10 * 60_000
  await db.idleTask(id, title, paths.checkout, { at: new Date(start).toISOString(), status })
  for (const [index, [kind, payload]] of chat.entries()) {
    await db.message(id, kind, JSON.stringify(payload), new Date(start + index * 2000).toISOString())
  }
  await db.close()
  return id
}

/** An idle agent whose turn holds every kind of tool line among prose, then a second turn. */
export async function seedCalmSpacing(title: string): Promise<string> {
  return seed(title, 'idle', rows())
}

/** A running agent whose last call has no result yet. */
export async function seedCalmRunning(title: string): Promise<string> {
  return seed(title, 'running', [
    ['prompt', { text: CALM_SPACING.prompt }],
    ['sdk', text(CALM_SPACING.first)],
    ...read(0, 'src/routes/orders.ts'),
    ['sdk', text(CALM_SPACING.third)],
    ['sdk', call('toolu_space_live', 'Bash', { command: CALM_SPACING.running })],
  ])
}

/** The agent's transcript region. */
export const spacingTranscript = (page: Page) => page.getByRole('main').getByRole('region', { name: 'Transcript' })

const callOf = (page: Page, words: string) => spacingTranscript(page).locator('details', { hasText: words }).first()

/** A paragraph of the agent's words once the reply has rendered, never its plain placeholder. */
export const proseOf = (page: Page, words: string) => spacingTranscript(page).locator('p', { hasText: words })

/** A tool line's row, found by the words it starts with. */
export const toolLine = (page: Page, words: string) => callOf(page, words).locator(':scope > summary')

/** What an opened tool line shows under its row. */
export const toolCard = (page: Page, words: string) => callOf(page, words).locator(':scope > summary + div')

/** The edges of an element's box in CSS pixels. */
export async function edgesOf(locator: Locator): Promise<{ top: number; bottom: number; left: number; right: number }> {
  await expect(locator).toBeVisible()
  const box = await locator.boundingBox()
  expect(box, 'a laid out element').not.toBeNull()
  const { x = 0, y = 0, width = 0, height = 0 } = box ?? {}
  return { top: y, bottom: y + height, left: x, right: x + width }
}

/** The room between the bottom of one element and the top of the next, rounded to a pixel. */
export async function gapBetween(upper: Locator, lower: Locator): Promise<number> {
  return Math.round((await edgesOf(lower)).top - (await edgesOf(upper)).bottom)
}

/** The rooms between each pair of consecutive elements. */
export async function gapsAlong(locators: readonly Locator[]): Promise<number[]> {
  const gaps: number[] = []
  for (const [index, lower] of locators.entries()) {
    const upper = locators[index - 1]
    if (upper !== undefined) {
      gaps.push(await gapBetween(upper, lower))
    }
  }
  return gaps
}
