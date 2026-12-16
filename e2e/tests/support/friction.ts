import { randomUUID } from 'node:crypto'
import type { APIRequestContext, Page } from '@playwright/test'
import type { FrictionLedger } from '@seti/shared'
import { openSeedDb } from './db.js'
import { paths } from './env.js'
import { apiData, expect } from './fixtures.js'

const SESSION = 'friction-session'
const DAY_MS = 24 * 60 * 60_000

/** The pattern a seeded agent shows: a file send with too many paths, fixed on retry. */
export const SEND_FIX = 'mcp__seti__send_file: arguments fixed on retry'

const sdk = (payload: Record<string, unknown>) => ({ session_id: SESSION, uuid: randomUUID(), ...payload })

const call = (id: string, input: Record<string, unknown>) =>
  sdk({
    type: 'assistant',
    parent_tool_use_id: null,
    message: {
      id: randomUUID(),
      type: 'message',
      role: 'assistant',
      model: 'claude',
      content: [{ type: 'tool_use', id, name: 'mcp__seti__send_file', input }],
    },
  })

const result = (id: string, content: string, isError: boolean) =>
  sdk({
    type: 'user',
    parent_tool_use_id: null,
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }] },
  })

const TOO_MANY =
  'MCP error -32602: Invalid arguments for tool send_file: [{"code":"too_big","maximum":10,"path":["paths"]}]'

/** One turn that sends files with too many paths, then with fewer, and ends. */
function turn(day: number): [string, unknown][] {
  const [first, second] = [`toolu_f${String(day)}a`, `toolu_f${String(day)}b`]
  return [
    ['prompt', { text: 'Send me the screenshots.' }],
    ['sdk', call(first, { paths: Array.from({ length: 11 }, (_, i) => `shots/shot-${String(i)}.png`) })],
    ['sdk', result(first, TOO_MANY, true)],
    ['sdk', call(second, { paths: ['shots.zip'] })],
    ['sdk', result(second, 'Sent.', false)],
    [
      'sdk',
      sdk({ type: 'result', subtype: 'success', is_error: false, result: 'Sent.', duration_ms: 1, num_turns: 1 }),
    ],
  ]
}

/** An idle agent that hit the same bad file send yesterday and today, with its ledger built. */
export async function seedFriction(request: APIRequestContext, title: string): Promise<string> {
  const db = openSeedDb()
  const id = randomUUID()
  const now = Date.now()
  await db.idleTask(id, title, paths.checkout, new Date(now - 2 * DAY_MS).toISOString())
  for (const day of [1, 0]) {
    const start = now - day * DAY_MS - 10 * 60_000
    for (const [index, [kind, payload]] of turn(day).entries()) {
      await db.message(id, kind, JSON.stringify(payload), new Date(start + index * 2000).toISOString())
    }
  }
  await db.close()
  const ledger = await apiData<FrictionLedger>(request, `/dreams/friction?task=${id}`)
  expect(ledger.agents[0]?.patterns.map((pattern) => pattern.label).join('\n')).toContain(SEND_FIX)
  return id
}

/** The Friction section of the Dreams view, once the agent's card shows. */
export async function frictionCard(page: Page, title: string) {
  const section = page.getByRole('region', { name: 'Friction' })
  await expect(section).toBeVisible()
  const card = section.locator('details').filter({ has: page.locator('summary', { hasText: title }) })
  await expect(card).toBeVisible()
  return card
}
