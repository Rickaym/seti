import { dbShapeSchema } from '@seti/shared'
import { beforeAll, describe, expect, it } from 'vitest'
import { readCatalog } from './db-catalog.js'
import { ENUM_LIKE_MAX } from './db-shape-columns.js'
import { setiWords } from './db-shape-words.js'
import { shapeSummary, takeShape, type TakenShape } from './db-shape.js'
import { sql } from './db.js'
import { MIGRATIONS } from './store/schema.js'
import { ADVERSARIAL, seedAdversarial } from './test-db-shape.js'

const words = await setiWords()
const TAKEN_AT = new Date('2026-12-13T03:46:05Z')

/** Pieces of the adversarial rows that would betray them even when cut out of a longer value. */
const FRAGMENTS = ['lovelace', 'Lovelace', 'payroll', 'example', 'corp', '4410', '/home', 'sk-shape', '03:46', '12-13']

function expectNoData(taken: TakenShape): void {
  const text = JSON.stringify(taken.shape)
  for (const secret of [...ADVERSARIAL, ...FRAGMENTS]) {
    expect(text).not.toContain(secret)
  }
}

describe('seti db shape', () => {
  let filled: Set<string>
  let tables: string[]
  let low: TakenShape
  let high: TakenShape

  beforeAll(async () => {
    filled = await seedAdversarial(sql, 0, ADVERSARIAL.length)
    tables = (await readCatalog(sql)).map((table) => table.name)
    low = await takeShape(sql, words, TAKEN_AT)
    await seedAdversarial(sql, ADVERSARIAL.length, ENUM_LIKE_MAX + 16)
    high = await takeShape(sql, words, TAKEN_AT)
  }, 600_000)

  it('seeds adversarial text into nearly every table, the ones that matter included', () => {
    expect(filled.size / tables.length).toBeGreaterThan(0.95)
    for (const table of ['task', 'task_message', 'audit_event', 'connection', 'permission_rule', 'channel']) {
      expect(filled.has(table)).toBe(true)
    }
  })

  it('holds none of it while every text column is enum-like', () => {
    expectNoData(low)
    expect(low.shape.tables.task?.columns.title?.other_values).toBe(ADVERSARIAL.length)
    expect(low.outside).toBeGreaterThan(1000)
  })

  it('holds none of it once every value is distinct', () => {
    expectNoData(high)
    const title = high.shape.tables.task?.columns.title
    expect(title?.values).toBeUndefined()
    expect(title?.distinct).toBe(80)
  })

  it('keeps a code literal of an enum-like column, by share', () => {
    const scope = low.shape.tables.change_request?.columns.scope
    expect(scope?.values).toEqual({ agent: 1 })
    expect(scope?.other_values).toBe(0)
  })

  it("never names a value of a name column, even one of Seti's words", () => {
    const name = low.shape.tables.credential_profile?.columns.name
    expect(words.has('Default')).toBe(true)
    expect(name?.values).toBeUndefined()
    expect(name?.other_values).toBe(ADVERSARIAL.length + 1)
  })

  it('states the version, the month and rounded counts, and parses as a shape file', () => {
    expect(high.shape.migration).toBe(MIGRATIONS.at(-1)?.version)
    expect(high.shape.taken).toBe('2026-12')
    expect(high.shape.tables.task?.rows).toBe(80)
    expect(high.shape.other_tables).toBeUndefined()
    expect(dbShapeSchema.parse(high.shape)).toEqual(high.shape)
    expect(shapeSummary(high)).toMatch(/^\d+ tables, \d+ values outside Seti's words, counted only$/)
  })

  it('measures how many rows point at each parent', () => {
    const key = high.shape.tables.task_message?.references?.find((ref) => ref.table === 'task')
    expect(key).toEqual({ columns: ['task_id'], table: 'task', per_parent: { p50: 1, p95: 1, max: 1 }, parents: 1 })
  })
})
