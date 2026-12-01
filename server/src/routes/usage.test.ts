import type { UsageReport } from '@seti/shared'
import { beforeAll, describe, expect, it } from 'vitest'
import { createApp } from '../app.js'
import { sql } from '../db.js'
import { USER_AUTH } from '../test-auth.js'

const app = createApp()
const today = new Date().toISOString().slice(0, 10)
const daysAgo = (n: number) => new Date(Date.parse(today) - n * 86_400_000).toISOString().slice(0, 10)

const get = async (query: string) =>
  app.request(`/api/usage?${query}`, { headers: { host: 'localhost', ...USER_AUTH } })

async function report(query: string): Promise<UsageReport> {
  const res = await get(query)
  expect(res.status).toBe(200)
  return ((await res.json()) as { data: UsageReport }).data
}

interface Seed {
  day: string
  workspace: string
  task: string
  kind: string
  name: string
  calls: number
  errors?: number
  asks?: number
}

async function seed(rows: readonly Seed[]): Promise<void> {
  for (const row of rows) {
    await sql`INSERT INTO tool_usage (day, workspace_id, task_id, agent, runtime, model, kind, name, calls, errors, asks)
      VALUES (${row.day}, ${row.workspace}, ${row.task}, ${`Agent ${row.task}`}, 'claude', '', ${row.kind},
        ${row.name}, ${row.calls}, ${row.errors ?? 0}, ${row.asks ?? 0})`
    if (row.kind === 'command') {
      continue
    }
    await sql`INSERT INTO tool_usage_hour (day, workspace_id, task_id, hour, calls)
      VALUES (${row.day}, ${row.workspace}, ${row.task}, 9, ${row.calls}) ON CONFLICT (day, workspace_id, task_id, hour)
      DO UPDATE SET calls = tool_usage_hour.calls + EXCLUDED.calls`
  }
}

beforeAll(async () => {
  await sql`DELETE FROM tool_usage_backfill`
  await seed([
    { day: today, workspace: 'w1', task: 'a1', kind: 'builtin', name: 'Bash', calls: 10, errors: 1, asks: 2 },
    { day: daysAgo(1), workspace: 'w1', task: 'a1', kind: 'mcp', name: 'slack/send', calls: 4, asks: 3 },
    { day: daysAgo(1), workspace: 'w1', task: 'a2', kind: 'mcp', name: 'slack/read', calls: 2 },
    { day: daysAgo(2), workspace: 'w1', task: 'a2', kind: 'seti', name: 'set_status', calls: 5, errors: 2 },
    { day: daysAgo(2), workspace: 'w1', task: 'a2', kind: 'skill', name: 'dataviz', calls: 1 },
    { day: daysAgo(2), workspace: 'w1', task: 'a1', kind: 'command', name: 'dataviz', calls: 1 },
    { day: daysAgo(3), workspace: 'w2', task: 'b1', kind: 'builtin', name: 'Read', calls: 7 },
    { day: daysAgo(40), workspace: 'w1', task: 'a1', kind: 'builtin', name: 'Bash', calls: 100 },
  ])
})

describe('GET /api/usage', () => {
  it('refuses a query without an explicit workspace or with a bad range', async () => {
    for (const query of [
      'days=7',
      'workspace=w1',
      'workspace=w1&days=14',
      'workspace=w1&days=7&from=2026-01-01&to=2026-01-02',
      'workspace=w1&from=2026-02-01&to=2026-01-01',
      'workspace=w1&from=2024-01-01&to=2026-01-01',
      'workspace=w%201&days=7',
    ]) {
      expect((await get(query)).status, query).toBe(400)
    }
  })

  it('scopes to one workspace, sums each kind and sorts by calls', async () => {
    const usage = await report('workspace=w1&days=7')
    expect(usage).toMatchObject({ from: daysAgo(6), to: today, backfilling: false, calls: 22, errors: 3 })
    expect(usage.daily).toEqual([0, 0, 0, 0, 6, 6, 10])
    expect(usage.hours[9]).toBe(22)
    expect(usage.tools.map((row) => [row.name, row.calls, row.errors])).toEqual([['Bash', 10, 1]])
    expect(usage.servers).toMatchObject([
      { server: 'slack', calls: 6, asks: 3, agents: 2, tools: [{ name: 'send' }, { name: 'read' }] },
    ])
    expect(usage.seti.map((row) => [row.name, row.calls, row.errors])).toEqual([['set_status', 5, 2]])
    expect(usage.skills).toEqual([{ name: 'dataviz', by_agent: 1, by_user: 1, agents: 2 }])
    expect(usage.agents.map((row) => [row.task_id, row.calls, row.active_days])).toEqual([
      ['a1', 14, 2],
      ['a2', 8, 2],
    ])
    expect(usage.asks.map((row) => [row.name, row.asks])).toEqual([
      ['slack/send', 3],
      ['Bash', 2],
    ])
  })

  it('reads every workspace on request, one agent, and a custom range', async () => {
    expect((await report('workspace=all&days=7')).calls).toBe(29)
    expect((await report('workspace=w1&days=7&agent=a2')).agents.map((row) => row.task_id)).toEqual(['a2'])
    expect((await report(`workspace=w1&from=${daysAgo(45)}&to=${daysAgo(30)}`)).calls).toBe(100)
    expect((await report('workspace=w1&days=90')).calls).toBe(122)
  })

  it('says while older transcripts are still being counted', async () => {
    await sql`INSERT INTO tool_usage_backfill (cut, audit_cut) VALUES (1, 1)`
    expect((await report('workspace=w1&days=7')).backfilling).toBe(true)
    await sql`DELETE FROM tool_usage_backfill`
  })
})
