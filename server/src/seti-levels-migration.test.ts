import { describe, expect, it } from 'vitest'
import { migrateWith } from './test-migration.js'

interface Outcome {
  levels: { id: string; seti_level: string }[]
  notes: { seti_control: string | null; was: string | null }[]
  audit: { summary: string; detail: string }[]
}

const task = (id: string) =>
  `INSERT INTO task (id, title, cwd, status, created_at, updated_at) VALUES ('${id}', '${id}', '/tmp', 'idle', 'x', 'x');`

const level = (id: string, value: string) => `UPDATE task SET seti_level = '${value}' WHERE id = '${id}';`

const note = (id: string, payload: object) =>
  `INSERT INTO task_message (task_id, kind, payload, created_at) VALUES ('${id}', 'seti', '${JSON.stringify(payload)}', 'x');`

async function migrate(seed: string, runs = 1): Promise<Outcome> {
  return migrateWith(
    'workers_level_to_self',
    seed,
    async (tx) => {
      const levels = await tx<Outcome['levels']>`SELECT id, seti_level FROM task ORDER BY id`
      const notes = await tx<Outcome['notes']>`SELECT payload::json ->> 'seti_control' AS seti_control,
        payload::json ->> 'seti_control_was' AS was FROM task_message WHERE kind = 'seti' ORDER BY id`
      const audit = await tx<Outcome['audit']>`SELECT summary, detail FROM audit_event
        WHERE kind = 'system.seti_levels_migrated'`
      return { levels: [...levels], notes: [...notes], audit: [...audit] }
    },
    runs,
  )
}

const SEED = [
  ...['a-lead', 'b-self', 'c-off', 'd-full'].map(task),
  level('a-lead', 'workers'),
  level('c-off', 'off'),
  level('d-full', 'full'),
  note('a-lead', { error: 'Seti control set to Workers', seti_control: 'workers', seti_control_was: 'self' }),
  note('d-full', { error: 'Seti control set to Full', seti_control: 'full', seti_control_was: 'workers' }),
  note('b-self', { error: 'Seti control on', seti_control: true }),
].join('\n')

describe('the migration folding Seti control Workers into Self', () => {
  it('moves every agent and note at Workers to Self, keeps the rest, and audits it once', async () => {
    const outcome = await migrate(SEED, 2)
    expect(outcome.levels).toEqual([
      { id: 'a-lead', seti_level: 'self' },
      { id: 'b-self', seti_level: 'self' },
      { id: 'c-off', seti_level: 'off' },
      { id: 'd-full', seti_level: 'full' },
    ])
    expect(outcome.notes).toEqual([
      { seti_control: 'self', was: 'self' },
      { seti_control: 'full', was: 'self' },
      { seti_control: 'true', was: null },
    ])
    expect(outcome.audit).toHaveLength(1)
    expect(outcome.audit[0]?.summary).toContain('moved 1 agents to Self')
    expect(JSON.parse(outcome.audit[0]?.detail ?? '{}')).toMatchObject({ agents: ['a-lead'], previous: 'workers' })
  })

  it('leaves Workers impossible to store afterwards', async () => {
    await expect(
      migrateWith('workers_level_to_self', task('g'), async (tx) => tx`UPDATE task SET seti_level = 'workers'`),
    ).rejects.toThrow(/task_seti_level_check/)
  })

  it('writes no audit event when no agent was at Workers', async () => {
    expect((await migrate(task('h'))).audit).toEqual([])
  })
})
