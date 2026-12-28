import { describe, expect, it } from 'vitest'
import { AUDITED_CALLS } from './store/schema-audited.js'
import { migrateWith } from './test-migration.js'

describe('the audited calls migration', () => {
  it('waits for no lock longer than its limit, which ends with it, and indexes the agent', async () => {
    expect(AUDITED_CALLS.trimStart()).toMatch(/^SET LOCAL lock_timeout = '15s';/)
    const { left, indexes } = await migrateWith('audited_calls', 'SELECT 1', async (tx, schema) => ({
      left: await tx<{ lock_timeout: string }[]>`SHOW lock_timeout`,
      indexes: await tx<{ indexdef: string }[]>`SELECT indexdef FROM pg_indexes
        WHERE schemaname = ${schema} AND indexname = 'audited_call_task'`,
    }))
    expect(left[0]?.lock_timeout).toBe('0')
    expect(indexes[0]?.indexdef).toMatch(/\(task_id\)$/)
  })
})
