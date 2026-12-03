import { describe, expect, it } from 'vitest'
import { migrateWith } from './test-migration.js'

interface Outcome {
  workers: { id: string; workers: boolean }[]
  audit: { summary: string; detail: string }[]
}

const quoted = (text: string) => `'${text}'`

const task = (id: string, lead: string | null = null) =>
  `INSERT INTO task (id, title, cwd, status, created_at, updated_at, delegated_by)
    VALUES ('${id}', '${id}', '/tmp', 'idle', 'x', 'x', ${lead === null ? 'NULL' : quoted(lead)});`

async function migrate(seed: string): Promise<Outcome> {
  return migrateWith('task_workers_switch', seed, async (tx) => {
    const workers = await tx<Outcome['workers']>`SELECT id, workers FROM task ORDER BY id`
    const audit = await tx<Outcome['audit']>`SELECT summary, detail FROM audit_event
      WHERE kind = 'system.workers_switch'`
    return { workers: [...workers], audit: [...audit] }
  })
}

describe('the migration making workers a switch of each agent', () => {
  it('turns it off for every agent and audits once, naming the leads whose workers keep running', async () => {
    const outcome = await migrate([task('a-lead'), task('b-worker', 'a-lead'), task('c-alone')].join('\n'))
    expect(outcome.workers).toEqual([
      { id: 'a-lead', workers: false },
      { id: 'b-worker', workers: false },
      { id: 'c-alone', workers: false },
    ])
    expect(outcome.audit).toHaveLength(1)
    expect(outcome.audit[0]?.summary).toContain('off for 2 agents')
    expect(JSON.parse(outcome.audit[0]?.detail ?? '{}')).toMatchObject({ kept_live_workers: ['a-lead'] })
  })

  it('writes no audit event on an install without agents', async () => {
    expect((await migrate('SELECT 1;')).audit).toEqual([])
  })
})
