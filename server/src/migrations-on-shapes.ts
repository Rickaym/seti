import type { AuditChainStatus, DbShape } from '@seti/shared'
import { fillToShape, type FillOptions, type FillReport } from './db-shape-fill.js'
import { migrate, type Pool } from './pg.js'
import { verifyAuditChain } from './store/audit.js'
import type { Migration } from './store/migration.js'
import { MIGRATIONS } from './store/schema.js'

/** Seti is down while migrations run at startup, so none may take longer at a shape's full scale. */
export const MIGRATION_BUDGET_MS = 60_000

interface MigrationTiming {
  version: number
  name: string
  ms: number
  /** The time divided by the fraction of rows filled: what the shape's full size would take. */
  scaled_ms: number
}

export interface ShapeRun {
  fill: FillReport
  timings: MigrationTiming[]
  /** Migrations over the budget at full scale. */
  slow: MigrationTiming[]
  chain: AuditChainStatus
}

export interface RunOptions extends FillOptions {
  migrations?: readonly Migration[]
  budgetMs?: number
}

/**
 * Builds the shape's schema in an empty database, fills it, then applies every later migration
 * one at a time through `migrate`, timing each, and verifies the audit chain.
 */
export async function runOnShape(pool: Pool, shape: DbShape, options: RunOptions = {}): Promise<ShapeRun> {
  const list = options.migrations ?? MIGRATIONS
  if (!list.some((migration) => migration.version === shape.migration)) {
    throw new Error(`The shape was taken at migration ${String(shape.migration)}, which no migration has`)
  }
  const [tables] = await pool<{ n: number }[]>`SELECT count(*) AS n FROM information_schema.tables
    WHERE table_schema = current_schema()`
  if ((tables?.n ?? 0) > 0) {
    throw new Error('runOnShape needs an empty database')
  }
  await migrate(pool, shape.migration, list)
  const fill = await fillToShape(pool, shape, options)
  const timings: MigrationTiming[] = []
  for (const migration of list.filter((m) => m.version > shape.migration)) {
    const started = performance.now()
    await migrate(pool, migration.version, list).catch((e: unknown) => {
      const reason = e instanceof Error ? e.message : String(e)
      throw new Error(`Migration ${String(migration.version)} ${migration.name} failed on the shape: ${reason}`)
    })
    const ms = Math.round(performance.now() - started)
    timings.push({ version: migration.version, name: migration.name, ms, scaled_ms: Math.round(ms / fill.fraction) })
  }
  const budget = options.budgetMs ?? MIGRATION_BUDGET_MS
  const chain = await verifyAuditChain(pool)
  return { fill, timings, slow: timings.filter((timing) => timing.scaled_ms > budget), chain }
}
