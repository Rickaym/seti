import type { DbShapeColumn } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { describeColumn } from './db-shape-columns.js'
import { powerAbove, powerBelow, rounded } from './db-shape-numbers.js'
import { sql } from './db.js'

const WORDS = new Set(['sdk', 'prompt', 'api.github.com', 'type', 'message'])

/** Describes one column of a scratch table filled by `rows`, inside a transaction rolled back. */
async function probe(type: string, rows: string): Promise<DbShapeColumn> {
  const rolledBack = Object.assign(new Error('rolled back'), { shape: undefined as DbShapeColumn | undefined })
  await sql
    .begin(async (tx) => {
      await tx.unsafe(`CREATE TEMP TABLE shape_probe (v ${type}) ON COMMIT DROP`)
      await tx.unsafe(`INSERT INTO shape_probe (v) ${rows}`)
      const [count] = await tx<{ n: number }[]>`SELECT count(*) AS n FROM shape_probe`
      const column = { name: 'v', type, nullable: true, generated: false, sequence: false, default: null }
      const target = { table: 'shape_probe', column, rows: count?.n ?? 0 }
      rolledBack.shape = (await describeColumn(tx, target, WORDS)).shape
      throw rolledBack
    })
    .catch((e: unknown) => {
      if (e !== rolledBack) {
        throw e
      }
    })
  if (rolledBack.shape === undefined) {
    throw new Error('the probe did not run')
  }
  return rolledBack.shape
}

describe('describing one column', () => {
  it('keeps only Seti words of an enum-like column, and never a host even when it is a literal', async () => {
    const shape = await probe(
      'text',
      `VALUES ('sdk'), ('sdk'), ('sdk'), ('prompt'), ('api.github.com'), ('jane'), (NULL), (NULL)`,
    )
    expect(shape).toMatchObject({
      type: 'text',
      nulls: 0.25,
      distinct: 4,
      values: { sdk: 0.5, prompt: 0.17 },
      other_values: 2,
      bytes: { p50: 3, p95: 14, max: 14 },
    })
  })

  it('names no value once a column holds more than 64 distinct values', async () => {
    const shape = await probe(
      'text',
      `SELECT CASE WHEN i % 2 = 0 THEN 'sdk' ELSE 'name ' || i END FROM generate_series(1, 300) i`,
    )
    expect(shape.values).toBeUndefined()
    expect(shape.other_values).toBeUndefined()
    expect(shape.distinct).toBe(150)
  })

  it('reads the formats of times without any time', async () => {
    const shape = await probe(
      'text',
      `VALUES ('2026-12-13T03:46:05.123Z'), ('2026-12-13T03:46:05.124Z'), ('2026-12-13T03:46:05Z'), ('soon')`,
    )
    expect(shape.formats).toEqual({ iso_ms_z: 0.5, iso_s_z: 0.25, other: 0.25 })
  })

  it('reads numbers as powers of ten and booleans as a share', async () => {
    expect((await probe('bigint', `VALUES (3), (1765597565123)`)).range).toEqual({ min: 1, max: 1e13 })
    expect((await probe('boolean', `VALUES (true), (false), (false), (NULL)`)).true_share).toBeCloseTo(0.33, 5)
  })

  it('reads a JSON skeleton with keys outside Seti words counted as one', async () => {
    const shape = await probe(
      'jsonb',
      `VALUES ('{"type":"user","message":{"a":[1,2,3]}}'), ('{"type":"x","jane@example.org":1}'), ('[1,2]')`,
    )
    expect(shape.json).toEqual({ share: 1, keys: { type: 1, message: 0.5, '*': 0.5 }, depth_p95: 3, array_p95: 3 })
  })

  it('rounds counts to two significant figures and ranges to powers of ten', () => {
    expect([rounded(0), rounded(7), rounded(1234567), rounded(0.000_123_4)]).toEqual([0, 7, 1_200_000, 0.000_12])
    expect([powerBelow(3456), powerAbove(3456), powerBelow(-3456), powerAbove(-3456)]).toEqual([
      1000, 10000, -10000, -1000,
    ])
  })
})
