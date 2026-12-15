import { describe, expect, it } from 'vitest'
import { readCatalog } from './db-catalog.js'
import { fillToShape } from './db-shape-fill.js'
import { syntheticShape } from './db-shape-synthetic.js'
import { sql } from './db.js'
import { runOnShape } from './migrations-on-shapes.js'
import { migrate } from './pg.js'
import { verifyAuditChain } from './store/audit.js'
import type { Migration } from './store/migration.js'
import { MIGRATIONS } from './store/schema.js'

const LATEST = MIGRATIONS.at(-1)?.version ?? 0
const ROWS = 40

/** Empties this test file's own database, so a schema can be built from any migration. */
async function emptyDatabase(): Promise<void> {
  await sql.unsafe('DROP SCHEMA public CASCADE; CREATE SCHEMA public')
}

async function shapeAt(version: number, rows = ROWS) {
  await emptyDatabase()
  await migrate(sql, version)
  const shape = syntheticShape(await readCatalog(sql), version, () => rows)
  await emptyDatabase()
  return shape
}

const through = (version: number) => MIGRATIONS.filter((migration) => migration.version <= version)

describe('filling a database to a shape', () => {
  it.each([120, 170, LATEST])(
    'fills nearly every table within its constraints at migration %i',
    async (version) => {
      const shape = await shapeAt(version)
      await migrate(sql, version)
      const report = await fillToShape(sql, shape, { seed: 'test' })
      const tables = Object.entries(report.tables)
      const short = tables.filter(([, table]) => table.rows < table.target * 0.75)
      expect(short.length / tables.length, JSON.stringify(short)).toBeLessThan(0.05)
      expect((await verifyAuditChain(sql)).ok).toBe(true)
      expect(report.fraction).toBe(1)
    },
    300_000,
  )

  it('fills children of a table that keeps only the rows its migrations wrote', async () => {
    const shape = await shapeAt(LATEST, 5)
    const kept = { ...shape, tables: { ...shape.tables, credential_profile: { rows: 1, columns: {} } } }
    await migrate(sql)
    const report = await fillToShape(sql, kept, { seed: 'kept' })
    expect(report.tables.task?.rows).toBe(5)
  }, 300_000)

  it('writes the same rows for the same seed', async () => {
    const shape = await shapeAt(LATEST, 5)
    const titles = async () => {
      await emptyDatabase()
      await migrate(sql)
      await fillToShape(sql, shape, { seed: 'same' })
      return (await sql<{ title: string }[]>`SELECT title FROM task ORDER BY id`).map((row) => row.title)
    }
    const first = await titles()
    expect(first).toHaveLength(5)
    expect(await titles()).toEqual(first)
  }, 300_000)
})

describe('migrations on a shape', () => {
  const planted = (sqlText: string): Migration[] => [
    ...through(LATEST),
    { version: LATEST + 1, name: 'planted', sql: sqlText },
  ]

  it('fails when a new constraint breaks the rows a shape holds', async () => {
    const shape = await shapeAt(LATEST)
    const run = runOnShape(sql, shape, { migrations: planted(`ALTER TABLE task ADD CHECK (length(title) < 3)`) })
    await expect(run).rejects.toThrow(/Migration \d+ planted failed on the shape/)
  }, 300_000)

  it('flags a migration that would take too long at the shape full size', async () => {
    const shape = await shapeAt(LATEST, 1000)
    const run = await runOnShape(sql, shape, {
      migrations: planted('SELECT pg_sleep(0.2)'),
      maxRows: 100,
      budgetMs: 1000,
    })
    expect(run.fill.fraction).toBeCloseTo(0.1, 5)
    expect(run.slow.map((timing) => timing.name)).toEqual(['planted'])
    expect(run.slow[0]?.scaled_ms).toBeGreaterThanOrEqual(2000)
    expect(run.chain.ok).toBe(true)
  }, 300_000)

  it('refuses a shape taken at a migration no entry has', async () => {
    await emptyDatabase()
    const shape = { format: 1 as const, migration: LATEST + 99, taken: '2026-12', tables: {} }
    await expect(runOnShape(sql, shape)).rejects.toThrow(/which no migration has/)
  })
})
