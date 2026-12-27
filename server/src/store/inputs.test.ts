import { randomUUID } from 'node:crypto'
import type { TaskInput } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { sql, tasks } from '../db.js'
import { taskInputs, unread } from './inputs.js'

interface Row {
  kind: 'input' | 'prompt' | 'seti'
  payload: object
}

const SOURCES = ['pr', 'team', 'channel', 'agent'] as const
const AT = '2026-01-01T00:00:00.000Z'
const LONG = 1000

/** Repeatable numbers from 0 up to 1, so a failing history can be run again. */
function randomFrom(seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 48_271) % 2_147_483_647
    return state / 2_147_483_647
  }
}

function randomPrompt(random: () => number): object {
  const auto = random() < 0.7
  return {
    text: random() < 0.1 ? '/compact' : 'go on',
    ...(auto ? { auto: true } : {}),
    ...(auto && random() < 0.2 ? { held: true } : {}),
    ...(random() < 0.15 ? { queued: 'removed' } : {}),
  }
}

/** When a channel's update may wait for the user's next message, and when any wants a turn now. */
function deliveryOf(source: string, pick: number): object {
  if (source === 'channel' && pick < 0.5) {
    return { delivery: 'with_message' }
  }
  return pick > 0.9 ? { delivery: 'now' } : {}
}

/** An update of any kind; only a channel's may wait for the user's next message. */
function randomInput(random: () => number, n: number): object {
  const base = {
    ...(random() < 0.1 ? { dismissed_at: AT } : {}),
    ...(random() < 0.1 ? { quiet: 'nothing_pending' } : {}),
  }
  if (random() < 0.15) {
    return { ...base, source: 'seti', kind: 'answered', request_id: `group-${String(n)}`, title: 'Answered' }
  }
  const source = SOURCES[Math.floor(random() * SOURCES.length)] ?? 'pr'
  return { ...base, source, message_id: n, ...deliveryOf(source, random()) }
}

function randomRow(random: () => number, n: number): Row {
  const pick = random()
  if (pick < 0.25) {
    return { kind: 'prompt', payload: randomPrompt(random) }
  }
  return pick < 0.35
    ? { kind: 'seti', payload: { error: 'A line' } }
    : { kind: 'input', payload: randomInput(random, n) }
}

async function taskWith(rows: readonly Row[]): Promise<string> {
  const id = randomUUID()
  await tasks.insert({ id, title: 'Reader', repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
  const stored = rows.map(({ kind, payload }) => ({
    task_id: id,
    kind,
    payload: JSON.stringify(payload),
    created_at: AT,
  }))
  for (let start = 0; start < stored.length; start += 1000) {
    await sql`INSERT INTO task_message ${sql(stored.slice(start, start + 1000))}`
  }
  return id
}

interface Stored {
  id: number
  kind: string
  payload: Record<string, unknown>
}

const isHeld = (row: Stored) => row.payload.delivery === 'with_message'

/** The unread updates found by walking the whole transcript in order. */
async function walked(taskId: string): Promise<Stored[]> {
  const records = await sql<{ id: number; kind: string; payload: string }[]>`SELECT id, kind, payload
    FROM task_message WHERE task_id = ${taskId} ORDER BY id`
  let open: Stored[] = []
  for (const record of records) {
    const row = { ...record, payload: JSON.parse(record.payload) as Record<string, unknown> }
    const { text, queued, auto, held } = row.payload
    if (row.kind === 'input' && row.payload.dismissed_at === undefined) {
      open.push(row)
    } else if (row.kind === 'prompt' && !String(text).startsWith('/') && queued !== 'removed') {
      open = open.filter((each) => isHeld(each) && auto === true && held !== true)
    }
  }
  return open
}

const idsOf = async (taskId: string, scope: Parameters<typeof unread>[1]) =>
  (await sql<{ id: number }[]>`SELECT id FROM task_message WHERE ${unread(taskId, scope)} ORDER BY id`).map(
    (row) => row.id,
  )

interface Plan {
  'Actual Rows': number
  'Actual Loops': number
  'Rows Removed by Filter'?: number
  Plans?: Plan[]
}

const rowsRead = (plan: Plan): number =>
  (plan['Actual Rows'] + (plan['Rows Removed by Filter'] ?? 0)) * plan['Actual Loops'] +
  (plan.Plans ?? []).reduce((sum, child) => sum + rowsRead(child), 0)

/** How many rows the unread query touches, by an index as on a transcript of any real size. */
async function cost(taskId: string, scope: Parameters<typeof unread>[1]): Promise<number> {
  return sql.begin(async (tx) => {
    await tx`SET LOCAL enable_seqscan = off`
    const [row] = await tx<{ 'QUERY PLAN': [{ Plan: Plan }] }[]>`EXPLAIN (ANALYZE, FORMAT JSON)
      SELECT id FROM task_message WHERE ${unread(taskId, scope)}`
    if (row === undefined) {
      throw new Error('PostgreSQL gave no plan')
    }
    return rowsRead(row['QUERY PLAN'][0].Plan)
  })
}

function wakingOf(unheld: readonly Stored[]): 'now' | 'after_turn' | null {
  if (unheld.length === 0) {
    return null
  }
  return unheld.some((row) => row.payload.delivery === 'now') ? 'now' : 'after_turn'
}

const history = (turns: number): Row[] => [
  ...Array.from({ length: turns }, (_, n): Row[] => [
    { kind: 'input', payload: { source: 'team', message_id: n } },
    { kind: 'seti', payload: { error: 'A line' } },
    { kind: 'prompt', payload: { text: 'go on', ...(n % 5 === 0 ? {} : { auto: true }) } },
  ]).flat(),
  { kind: 'prompt', payload: { text: 'and now' } },
  { kind: 'input', payload: { source: 'team', message_id: turns } },
]

describe('unread updates', () => {
  it('are the ones a walk of the whole transcript finds, over many histories', async () => {
    for (let seed = 1; seed <= 60; seed += 1) {
      const random = randomFrom(seed)
      const id = await taskWith(Array.from({ length: 5 + Math.floor(random() * 60) }, (_, n) => randomRow(random, n)))
      const open = await walked(id)
      const waiting = open.filter((row) => row.payload.quiet === undefined)
      const unheld = waiting.filter((row) => !isHeld(row))
      const answers = unheld.filter((row) => row.payload.kind === 'answered')
      const ofTeam = unheld.filter((row) => row.payload.source === 'team').map((row) => row.payload.message_id)
      const ids = (rows: readonly Stored[]) => rows.map((row) => row.id)
      const sources: TaskInput['source'][] = [...SOURCES, 'seti']

      expect(await idsOf(id, 'all'), `seed ${String(seed)}`).toEqual(ids(open))
      expect(await idsOf(id, 'held'), `seed ${String(seed)}`).toEqual(ids(open.filter(isHeld)))
      expect(await idsOf(id, 'unheld'), `seed ${String(seed)}`).toEqual(ids(open.filter((row) => !isHeld(row))))
      expect(await taskInputs.held(id)).toBe(waiting.some(isHeld))
      expect(await taskInputs.answersWaiting(id)).toBe(answers.length > 0)
      expect(new Set(await taskInputs.unreadAnswerGroups(id))).toEqual(
        new Set(answers.map((row) => row.payload.request_id)),
      )
      expect(await taskInputs.waking(id, sources)).toBe(wakingOf(unheld))
      const all = Array.from({ length: 70 }, (_, n) => n)
      expect([...(await taskInputs.waitingTeamMessages(id, all))].toSorted((a, b) => a - b)).toEqual(ofTeam)
      expect(await taskInputs.dismiss(id, Number.MAX_SAFE_INTEGER, AT)).toEqual(
        ids(waiting.filter((row) => row.payload.kind !== 'answered')),
      )
    }
  })

  it.each(['unheld', 'held', 'all'] as const)(
    'cost the same after a long history as a short one: %s',
    async (scope) => {
      const short = await taskWith(history(20))
      const long = await taskWith(history(LONG))
      await sql`ANALYZE task_message`

      expect(await cost(long, scope)).toBeLessThanOrEqual((await cost(short, scope)) + 10)
    },
  )
})
