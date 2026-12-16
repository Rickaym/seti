import type { FrictionLedger, MessageBody } from '@seti/shared'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createApp } from '../app.js'
import { sql, tasks, type BackfillMessage } from '../db.js'
import { fakeResult } from '../fake-sdk.js'
import { setiToolNamed } from '../seti-tools/catalog.js'
import { callSetiTool } from '../seti-tools/server.js'
import { assistant, toolResult, toolUse } from '../subtask-fixtures.js'
import { userApi } from '../test-api.js'
import { EA_AUTH } from '../test-auth.js'
import { buildAgent, buildLedger } from './build.js'
import { buildNightLedger } from './job.js'
import { readLedger } from './ledger.js'

/** Values planted in arguments and error bodies, which must reach nothing the ledger serves. */
const CANARIES = ['canary7f3a', 'CANARY-7F3A', 'leak.person@example.org', '+44 7700 900123', 'ghp_canary7f3aSECRET']
const PLANTED = CANARIES.join(' ')

const NOW = new Date('2026-12-14T22:00:00.000Z')
const DAYS = ['2026-12-13', '2026-12-14']
const base = { repo_id: null, cwd: '/tmp', worktree: false, session_id: null, source_session_id: null }

const A = 'friction-a'
const B = 'friction-b'

const ISSUE = `MCP error -32602: Invalid arguments for tool send_file: [{"code":"too_big","maximum":10,"path":["paths"],"message":"${PLANTED}"}]`

let seq = 0

/** One turn that sends files with too many paths, then again with fewer, and ends. */
function badArgsTurn(day: string, tool: string): BackfillMessage[] {
  const at = (minute: number) => `${day}T09:${String(minute).padStart(2, '0')}:00.000Z`
  seq += 1
  const [first, second, shell] = ['a', 'b', 'c'].map((x) => `toolu_${x}${String(seq)}`)
  const rows: [MessageBody, string][] = [
    [{ kind: 'prompt', payload: { text: `send them ${PLANTED}` } }, at(0)],
    [assistant([toolUse(first ?? '', tool, { paths: Array(11).fill(PLANTED), note: PLANTED })]), at(1)],
    [toolResult(first ?? '', ISSUE, { isError: true }), at(2)],
    [assistant([toolUse(second ?? '', tool, { paths: [PLANTED] })]), at(3)],
    [toolResult(second ?? '', 'sent'), at(4)],
    [assistant([toolUse(shell ?? '', 'Bash', { command: `git commit -m "${PLANTED}"` })]), at(5)],
    [toolResult(shell ?? '', `fatal: ${PLANTED}`, { isError: true }), at(6)],
    [{ kind: 'sdk', payload: fakeResult() } as MessageBody, at(7)],
  ]
  return rows.map(([body, when]) => ({ body, at: when }))
}

async function approvals(taskId: string, count: number): Promise<void> {
  for (let i = 0; i < count; i++) {
    const at = `2026-12-14T1${String(i)}:00:00.000Z`
    await sql`INSERT INTO permission_request (id, task_id, tool_name, summary, input, state, created_at, decided_at)
      VALUES (${`${taskId}-r${String(i)}`}, ${taskId}, 'Bash', ${PLANTED},
        ${JSON.stringify({ command: `gh pr merge ${String(800 + i)} --squash ${PLANTED}` })}, 'allowed', ${at},
        ${at.replace(':00:00', ':03:00')})`
  }
}

const everything = async () =>
  JSON.stringify([
    await sql`SELECT * FROM friction_day`,
    await sql`SELECT * FROM friction_scan`,
    await sql`SELECT kind, summary, detail FROM audit_event WHERE kind LIKE 'dream.%'`,
  ])

const expectClean = (text: string) => {
  for (const canary of CANARIES) {
    expect(text).not.toContain(canary)
  }
  expect(text.toLowerCase()).not.toContain('canary')
}

const api = userApi(() => createApp())

beforeAll(async () => {
  await tasks.insertImported({ ...base, id: A, title: 'Ledger A', pr_urls: [] }, [
    ...badArgsTurn(DAYS[0] ?? '', 'mcp__seti__send_file'),
    ...badArgsTurn(DAYS[1] ?? '', 'mcp__seti__send_file'),
  ])
  await tasks.insertImported({ ...base, id: B, title: 'Ledger B', pr_urls: [] }, [
    ...badArgsTurn(DAYS[1] ?? '', 'mcp__seti__send_file'),
    ...badArgsTurn(DAYS[1] ?? '', 'mcp__other__only_b'),
  ])
  await approvals(A, 3)
  await sql`UPDATE task SET seti_level = 'full' WHERE id = ${A}`
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('the friction ledger build', () => {
  it('finds each signature per day and keeps no argument value, message or error text', async () => {
    const written: string[] = []
    const capture = (chunk: unknown) => {
      written.push(String(chunk))
      return true
    }
    vi.spyOn(process.stdout, 'write').mockImplementation(capture)
    vi.spyOn(process.stderr, 'write').mockImplementation(capture)
    await buildLedger(NOW)
    const rows = await sql<{ day: string; kind: string; tool: string | null; fields: unknown; count: number }[]>`
      SELECT day, kind, tool, fields, count FROM friction_day WHERE task_id = ${A} ORDER BY day, kind`
    expect(rows).toEqual(
      expect.arrayContaining([
        {
          day: '2026-12-13',
          kind: 'bad_args',
          tool: 'mcp__seti__send_file',
          fields: { code: 'too_big', path: 'paths', limit: 10, changed: ['note', 'paths'] },
          count: 1,
        },
        expect.objectContaining({
          day: '2026-12-14',
          kind: 'permission',
          fields: { prefix: 'gh pr merge', outcome: 'approved' },
          count: 3,
        }),
      ]),
    )
    expectClean(await everything())
    expectClean(written.join(''))
  })

  it('leaves the same rows when built again, from its cursor or from nothing', async () => {
    const snapshot = async () => sql`SELECT * FROM friction_day ORDER BY task_id, day, sig`
    await buildLedger(NOW)
    const first = await snapshot()
    expect(await buildAgent(A, NOW)).toBeNull()
    await sql`UPDATE friction_scan SET from_day = '2026-12-08', last_id = 0 WHERE task_id = ${A}`
    await buildAgent(A, NOW)
    await sql`DELETE FROM friction_scan WHERE task_id = ${B}`
    await buildAgent(B, NOW)
    expect(await snapshot()).toEqual(first)
  })

  it('turns a signature into a case on two days, counts other agents and finds a rule candidate', async () => {
    const ledger = await readLedger(14, undefined, NOW)
    const own = ledger.agents.find((agent) => agent.task_id === A)?.patterns ?? []
    expect(own.find((one) => one.kind === 'bad_args')).toMatchObject({ case: true, days: 2, others: 1, count: 2 })
    expect(own.find((one) => one.kind === 'rule_candidate')).toMatchObject({
      tool: 'Bash',
      fields: { prefix: 'gh pr merge' },
      count: 3,
      case: true,
    })
    const onlyB = ledger.agents
      .find((agent) => agent.task_id === B)
      ?.patterns.find((one) => one.tool === 'mcp__other__only_b')
    expect(onlyB).toMatchObject({ case: false, days: 1, others: 0 })
    expect(ledger.fleet.find((one) => one.kind === 'bad_args' && one.tool === 'mcp__seti__send_file')).toMatchObject({
      agents: 2,
      count: 3,
    })
    expect(JSON.stringify(ledger.fleet)).not.toContain('"refs"')
  })
})

describe('reading the ledger', () => {
  it('serves the user and the EA the fleet and one agent, with no text', async () => {
    const fleet = await api.sendOk<FrictionLedger>('GET', '/dreams/friction?days=30')
    expect(fleet.agents.map((agent) => agent.title).sort((a, b) => a.localeCompare(b))).toEqual([
      'Ledger A',
      'Ledger B',
    ])
    const one = await api.sendOk<FrictionLedger>('GET', `/dreams/friction?task=${A}`, undefined, EA_AUTH)
    expect(one.agents.map((agent) => agent.task_id)).toEqual([A])
    expect(one.fleet).toEqual([])
    expectClean(JSON.stringify([fleet, one]))
    expect((await api.send('GET', '/dreams/friction?days=31')).status).toBe(400)
  })

  it("gives an agent its own friction with fleet counts, and refuses another agent's", async () => {
    const tool = setiToolNamed('find_in_transcript')
    const own = await callSetiTool(tool, A, { task: A, where: 'friction', since: '2026-12-01' })
    const text = own.content.map((block) => block.text).join('')
    expect('isError' in own).toBe(false)
    const patterns = (JSON.parse(text) as { patterns: { pattern: string; other_agents: number }[] }).patterns
    expect(patterns.find((one) => one.pattern.startsWith('mcp__seti__send_file: arguments fixed'))).toMatchObject({
      other_agents: 1,
    })
    expect(text).not.toContain('only_b')
    expectClean(text)
    const searched = await callSetiTool(tool, A, { task: A, where: 'friction', query: 'too_big', since: '2026-12-01' })
    const found = JSON.parse(searched.content.map((block) => block.text).join('')) as { patterns: { kind: string }[] }
    expect(found.patterns.map((one) => one.kind)).toEqual(['bad_args'])
    const other = await callSetiTool(tool, A, { task: B, where: 'friction' })
    expect(other).toMatchObject({ isError: true })
    expect(other.content.map((block) => block.text).join('')).toContain('only your own friction ledger')
    await sql`UPDATE task SET seti_level = 'self' WHERE id = ${B}`
    const self = await callSetiTool(tool, B, { where: 'friction', since: '2026-12-01' })
    const selfText = self.content.map((block) => block.text).join('')
    expect(selfText).toContain('mcp__other__only_b')
    expect(selfText).not.toContain('gh pr merge')
    expectClean(selfText)
  })
})

describe('the nightly build', () => {
  it('runs once per planned night and audits one line of counts', async () => {
    await sql`INSERT INTO dream_night (night, zone, window_start, window_end, state, created_at)
      VALUES ('2026-12-14', 'UTC', '2026-12-14T01:00:00.000Z', '2026-12-14T05:00:00.000Z', 'open', ${NOW.toISOString()})`
    await sql`INSERT INTO friction_day (task_id, day, sig, kind, count, first_at, last_at)
      VALUES (${A}, '2026-10-01', 'old', 'loop', 1, '2026-10-01T00:00:00.000Z', '2026-10-01T00:00:00.000Z')`
    await buildNightLedger('2026-12-14', NOW)
    await buildNightLedger('2026-12-14', NOW)
    const events = await sql<{ detail: string }[]>`SELECT detail FROM audit_event WHERE kind = 'dream.friction_built'`
    expect(events).toHaveLength(1)
    expect(JSON.parse(events[0]?.detail ?? '{}')).toMatchObject({ night: '2026-12-14', agents: 2, pruned: 1 })
    expect(await sql`SELECT 1 FROM friction_day WHERE day = '2026-10-01'`).toHaveLength(0)
    expectClean(await everything())
  })
})
