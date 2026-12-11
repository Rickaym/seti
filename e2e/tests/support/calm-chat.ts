import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { openSeedDb } from './db.js'
import { paths } from './env.js'

const SESSION = 'calm-chat-session'

/** What the seeded Calm chat says, in transcript order. */
export const CALM_CHAT = {
  prompt: 'Add cursor pagination to GET /orders. Keep the old page parameter working for one release.',
  reply:
    'The route reads every order with an offset, so deep pages scan the whole table. I will add a `cursor` and `limit`, keep `page` as a fallback, and cover both in the route tests.',
  outro: 'Both forms of the query pass the route tests.',
} as const

const sdk = (payload: Record<string, unknown>) => ({ session_id: SESSION, uuid: randomUUID(), ...payload })

const assistant = (content: unknown[]) =>
  sdk({
    type: 'assistant',
    parent_tool_use_id: null,
    message: { id: randomUUID(), type: 'message', role: 'assistant', model: 'claude', content },
  })

const call = (id: string, name: string, input: Record<string, unknown>) =>
  assistant([{ type: 'tool_use', id, name, input }])

const result = (id: string, content: string) =>
  sdk({
    type: 'user',
    parent_tool_use_id: null,
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content }] },
  })

const OLD =
  "  const page = Number(c.req.query('page') ?? 1)\n  const rows = await listOrders({ offset: (page - 1) * 50, limit: 50 })"
const NEW =
  '  const query = pageQuery.parse(c.req.query())\n  const rows = await listOrders(cursorOf(query))\n  const next = rows.length === query.limit ? encodeCursor(rows.at(-1)) : null'

function chatRows(): [string, unknown][] {
  const reads = ['src/routes/orders.ts', 'src/db/orders.ts', 'test/orders.test.ts']
  return [
    ['prompt', { text: CALM_CHAT.prompt }],
    ['sdk', assistant([{ type: 'text', text: CALM_CHAT.reply }])],
    ...reads.flatMap((file, n): [string, unknown][] => [
      ['sdk', call(`toolu_calm_read_${String(n)}`, 'Read', { file_path: `/work/api/${file}` })],
      ['sdk', result(`toolu_calm_read_${String(n)}`, 'export const ordersRoute = new Hono()')],
    ]),
    [
      'sdk',
      call('toolu_calm_edit', 'Edit', {
        file_path: '/work/api/src/routes/orders.ts',
        old_string: OLD,
        new_string: NEW,
      }),
    ],
    ['sdk', result('toolu_calm_edit', 'The file has been updated.')],
    ['sdk', call('toolu_calm_test', 'Bash', { command: 'pnpm test orders', description: 'Run the route tests' })],
    ['sdk', result('toolu_calm_test', 'Tests 12 passed')],
    ['sdk', assistant([{ type: 'text', text: CALM_CHAT.outro }])],
  ]
}

/** An idle agent whose chat is the one the Calm mock-ups draw: a prompt, a reply and tool calls. */
export async function seedCalmChat(title: string): Promise<string> {
  const db = openSeedDb()
  const id = randomUUID()
  const start = Date.now() - 10 * 60_000
  await db.idleTask(id, title, paths.checkout, new Date(start).toISOString())
  for (const [index, [kind, payload]] of chatRows().entries()) {
    await db.message(id, kind, JSON.stringify(payload), new Date(start + index * 2000).toISOString())
  }
  await db.close()
  return id
}

/** The agent's message box. */
export const messageBox = (page: Page) => page.getByRole('main').locator('[data-composer]')
