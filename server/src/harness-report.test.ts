import { expect, it } from 'vitest'
import { sql, tasks } from './db.js'
import { harnessReport, sample } from './harness-report.js'

const result = {
  type: 'result',
  uuid: 'private',
  subtype: 'success',
  result: 'private',
  is_error: false,
  duration_ms: 50,
}
it('separates provider outcomes, interruptions and missing cost without emitting content', () => {
  const data = sample()
  const add = (runtime: string, value: unknown) => {
    data.add({ runtime, payload: JSON.stringify(value) })
  }
  add('claude', result)
  add('claude', { ...result, origin: { kind: 'task-notification' } })
  add('codex', {
    root: 'parent',
    message: {
      method: 'turn/completed',
      params: { threadId: 'parent', turn: { id: 'private', status: 'interrupted', items: [], error: null } },
    },
  })
  add('gemini', { seti: 'ended', turnId: 'private', result: 'private', stopReason: 'end_turn', usage: null, usd: 0.01 })
  add('unknown', result)
  data.add({ runtime: 'codex', payload: null })
  data.add({ runtime: 'claude', payload: '{' })
  const report = data.result()
  expect(report).toMatchObject({
    skipped: 3,
    background: 1,
    runtimes: [
      { runtime: 'claude', ok: 1, cost: { priced: 0, usd: null } },
      { runtime: 'codex', interrupted: 1, errors: 0, latencyMs: { p95: null } },
      { runtime: 'gemini', ok: 1, cost: { priced: 1, estimated: 1, usd: 0.01 } },
    ],
  })
  expect(JSON.stringify(report)).not.toContain('private')
})

it('compares adjacent weeks at the exact boundary using a read-only snapshot', async () => {
  const id = 'harness-report'
  await tasks.insert({ id, title: id, repo_id: null, cwd: '/tmp', worktree: false, sandbox: true, pr_urls: [] })
  const now = Date.parse('2030-01-15T00:00:00Z')
  for (const days of [0, 1, 7, 14, 15]) {
    const payload = JSON.stringify({ ...result, is_error: days === 7, duration_ms: days * 100 })
    await sql`INSERT INTO task_message(task_id,kind,payload,runtime,thread,turn_reply,created_at)
 VALUES(${id},'sdk',${payload},'claude','',true,${new Date(now - days * 86400000).toISOString()})`
  }
  const report = await harnessReport(sql, now)
  expect(report.recent.runtimes[0]).toMatchObject({ turns: 2, ok: 1, errors: 1, latencyMs: { p50: 100, p95: 700 } })
  expect(report.previous.rows).toBe(1)
  expect(report.change[0]?.completionPoints).toBe(-50)
  expect(report.change[1]?.completionPoints).toBeNull()
  expect(JSON.stringify(report)).not.toContain('private')
})
