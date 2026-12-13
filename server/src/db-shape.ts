import { DB_SHAPE_FORMAT, dbShapeSchema, type DbShape, type DbShapeFanOut, type DbShapeTable } from '@seti/shared'
import { ident, readCatalog, type CatalogForeignKey, type CatalogTable } from './db-catalog.js'
import { describeColumn } from './db-shape-columns.js'
import { rounded } from './db-shape-numbers.js'
import { namesValues, schemaNames, setiWords } from './db-shape-words.js'
import type { Db, Pool } from './pg.js'

/** A shape and what its summary line says. */
export interface TakenShape {
  shape: DbShape
  /** Distinct values in enum-like columns that are not Seti's words, counted only. */
  outside: number
}

async function fanOut(
  db: Db,
  table: string,
  key: CatalogForeignKey,
  parentRows: number,
): Promise<DbShapeFanOut | null> {
  if (parentRows === 0) {
    return null
  }
  const columns = key.columns.map(ident)
  const present = columns.map((column) => `${column} IS NOT NULL`).join(' AND ')
  const [row] = await db.unsafe<{ p50: number | null; p95: number | null; max: number | null; parents: number }[]>(
    `SELECT percentile_disc(0.5) WITHIN GROUP (ORDER BY n) AS p50,
      percentile_disc(0.95) WITHIN GROUP (ORDER BY n) AS p95, max(n) AS max, count(*) AS parents
    FROM (SELECT count(*) AS n FROM ${ident(table)}
      WHERE ${present} GROUP BY ${columns.join(', ')}) AS g`,
  )
  if (row === undefined || row.parents === 0) {
    return null
  }
  return {
    columns: key.columns,
    table: key.table,
    per_parent: { p50: rounded(row.p50 ?? 0), p95: rounded(row.p95 ?? 0), max: rounded(row.max ?? 0) },
    parents: rounded(Math.min(1, row.parents / parentRows)),
  }
}

/** The vocabulary of a column that may not name values, such as a name or a handle. */
const NO_WORDS: ReadonlySet<string> = new Set()

interface Context {
  db: Db
  words: ReadonlySet<string>
  names: Set<string>
  counts: Map<string, number>
}

async function describeTable(ctx: Context, table: CatalogTable): Promise<{ shape: DbShapeTable; outside: number }> {
  const rows = ctx.counts.get(table.name) ?? 0
  const shape: DbShapeTable = { rows: rounded(rows), columns: {} }
  let outside = 0
  let otherColumns = 0
  for (const column of table.columns) {
    if (!ctx.names.has(column.name)) {
      otherColumns += 1
      continue
    }
    const words = namesValues(table, column.name) ? ctx.words : NO_WORDS
    const described = await describeColumn(ctx.db, { table: table.name, column, rows }, words)
    shape.columns[column.name] = described.shape
    outside += described.others
  }
  if (otherColumns > 0) {
    shape.other_columns = otherColumns
  }
  const references: DbShapeFanOut[] = []
  for (const key of table.foreignKeys) {
    const known = ctx.names.has(key.table) && key.columns.every((c) => ctx.names.has(c))
    const found = known && rows > 0 ? await fanOut(ctx.db, table.name, key, ctx.counts.get(key.table) ?? 0) : null
    if (found !== null) {
      references.push(found)
    }
  }
  if (references.length > 0) {
    shape.references = references
  }
  return { shape, outside }
}

async function describe(db: Db, words: ReadonlySet<string>, now: Date): Promise<TakenShape> {
  const [head] = await db<{ version: number | null }[]>`SELECT max(version) AS version FROM schema_migration`
  const names = schemaNames()
  const catalog = await readCatalog(db)
  const own = catalog.filter((table) => names.has(table.name))
  const counts = new Map<string, number>()
  for (const table of own) {
    const [row] = await db.unsafe<{ n: number }[]>(`SELECT count(*) AS n FROM ${ident(table.name)}`)
    counts.set(table.name, row?.n ?? 0)
  }
  const ctx: Context = { db, words, names, counts }
  const tables: DbShape['tables'] = {}
  let outside = 0
  for (const table of own) {
    const described = await describeTable(ctx, table)
    tables[table.name] = described.shape
    outside += described.outside
  }
  const shape: DbShape = {
    format: DB_SHAPE_FORMAT,
    migration: head?.version ?? 0,
    taken: now.toISOString().slice(0, 7),
    tables,
  }
  if (own.length < catalog.length) {
    shape.other_tables = catalog.length - own.length
  }
  return { shape: dbShapeSchema.parse(shape), outside }
}

/** Describes the database in one read-only snapshot, holding none of its data. */
export async function takeShape(pool: Pool, words?: Set<string>, now = new Date()): Promise<TakenShape> {
  const vocabulary = words ?? (await setiWords())
  return pool.begin('isolation level repeatable read read only', async (tx) => describe(tx, vocabulary, now))
}

/** The line the command prints after writing the file. */
export function shapeSummary(taken: TakenShape): string {
  const tables = Object.keys(taken.shape.tables).length
  const values = taken.outside === 1 ? 'value' : 'values'
  return `${String(tables)} tables, ${String(taken.outside)} ${values} outside Seti's words, counted only`
}
