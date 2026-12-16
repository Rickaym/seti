import { randomUUID } from 'node:crypto'
import { memoryFileId } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { sql, tasks } from '../db.js'
import { dreamCleanups } from '../store/dream-proposals.js'
import { dreamRuns } from '../store/dreams.js'
import { dreamLog } from './log.js'
import { measureMemory } from './measure.js'

const GB = 1024 ** 3
const AT = Date.parse('2026-12-03T12:00:00.000Z')

async function agent(title: string): Promise<string> {
  const id = randomUUID()
  await tasks.insert({ id, title, repo_id: null, cwd: `/tmp/${id}`, worktree: false, pr_urls: [] })
  return id
}

async function dream(taskId: string, night: string, cost: number) {
  const run = await dreamRuns.start({ task_id: taskId, night, kind: 'nightly', model: 'm' })
  await dreamRuns.end(run.id, {
    state: 'done',
    reason: null,
    cost_usd: cost,
    steps: 5,
    denials: 0,
    memory_changes: 1,
    memory_filtered: 0,
    report: null,
  })
  return run
}

const revision = async (taskId: string, file: string, actor: string, at: string) =>
  sql`INSERT INTO revision (at, actor, task_id, object_type, object_id, before, after, reason)
    VALUES (${at}, ${actor}, ${taskId}, 'memory_file', ${memoryFileId(taskId, file)}, '{}', '{}', 'dream')`

describe('the dream log', () => {
  it('measures memory as its index and the part every session loads', () => {
    const index = Array.from({ length: 250 }, (_, i) => `- note ${String(i)}`).join('\n')
    const files = new Map([
      ['MEMORY.md', { text: `${index}\n`, sha256: '' }],
      ['deploy.md', { text: 'x'.repeat(100), sha256: '' }],
    ])
    const measured = measureMemory(files)
    expect(measured).toMatchObject({ files: 2, index_lines: 250 })
    expect(measured.bytes).toBe(index.length + 1 + 100)
    expect(measured.loaded_bytes).toBe(index.split('\n').slice(0, 200).join('\n').length)
  })

  it('sums what dreams measurably freed and changed, with cost per GB and Undo for each change', async () => {
    const builder = await agent('Builder')
    const writer = await agent('Writer')
    const first = await dream(builder, '2026-12-02', 0.4)
    await dreamRuns.measured(
      first.id,
      { bytes: 40_000, files: 6, index_lines: 50, loaded_bytes: 4000 },
      { bytes: 30_000, files: 5, index_lines: 41, loaded_bytes: 3200 },
    )
    const removed = { kind: 'rebuildable', target: '/w/a/node_modules', reason: 'r' } as const
    await dreamCleanups.add(first, { ...removed, bytes: 2 * GB, state: 'removed' })
    await dreamCleanups.add(first, { ...removed, target: '/w/b/node_modules', bytes: 0, state: 'refused' })
    const trashed = await dreamCleanups.add(first, {
      kind: 'trash',
      target: '/w/old.zip',
      reason: 'r',
      bytes: 0,
      state: 'pending',
    })
    await dreamCleanups.settle(trashed.id, 'trashed', null, GB)
    const [item] = await sql<{ id: string }[]>`INSERT INTO trash_item
        (task_id, proposal_id, kind, original_path, trash_path, bytes, created_at, purge_after)
      VALUES (${builder}, ${trashed.id}, 'trash', '/w/old.zip', '/t/x', ${GB}, ${first.started_at}, ${first.started_at})
      RETURNING id`
    await revision(builder, 'MEMORY.md', 'system', first.started_at)
    await revision(builder, 'MEMORY.md', 'user', new Date().toISOString())
    const second = await dream(writer, '2026-12-03', 0.2)
    await sql`INSERT INTO dream_tidy (run_id, task_id, kind, subject, label, reason, before, state, applied_at)
      VALUES (${second.id}, ${writer}, 'unsubscribe', '1', 'ci-alerts', 'shipped', '{}', 'applied', ${second.started_at})`
    await sql`INSERT INTO dream_night (night, zone, window_start, window_end, state, skipped, created_at)
      VALUES ('2026-12-03', 'UTC', ${second.started_at}, ${second.started_at}, 'ended', ${sql.json({ nothing_new: 2 })}, ${second.started_at})`

    const log = await dreamLog(30, AT)
    const mine = log.nights.flatMap((night) => night.runs).filter((run) => run.id === first.id || run.id === second.id)

    expect(log.nights.map((night) => night.night).slice(0, 2)).toEqual(['2026-12-03', '2026-12-02'])
    expect(log.nights[0]?.skipped).toEqual({ nothing_new: 2 })
    const [builderRun, writerRun] = [mine.find((r) => r.id === first.id), mine.find((r) => r.id === second.id)]
    expect(builderRun).toMatchObject({
      title: 'Builder',
      freed: { rebuildable: 2 * GB, clone: 0, trash: GB },
      refused: 1,
    })
    expect(builderRun?.undo).toEqual([
      expect.objectContaining({ kind: 'memory', label: 'MEMORY.md', state: 'done' }),
      { kind: 'trash', id: Number(item?.id), label: '/w/old.zip', state: 'open' },
    ])
    expect(writerRun?.undo).toEqual([
      expect.objectContaining({ kind: 'subscription', label: 'ci-alerts', state: 'open' }),
    ])
    expect(log.totals.cost_usd).toBeCloseTo(0.6)
    expect(log.totals.cost_per_gb).toBeCloseTo(0.2)
    expect(log.totals).toMatchObject({
      dreams: 2,
      freed: { rebuildable: 2 * GB, clone: 0, trash: GB },
      memory_bytes: -10_000,
      index_lines: -9,
      loaded_bytes: -800,
      unsubscribed: 1,
    })
    expect(log.totals.skipped).toBe(2)
  })

  it('leaves nights older than its days out', async () => {
    const old = await agent('Old')
    await dream(old, '2026-10-01', 1)
    expect((await dreamLog(30, AT)).nights.some((night) => night.night === '2026-10-01')).toBe(false)
  })
})
