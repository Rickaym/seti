import type { DbShape, DbShapeTable } from '@seti/shared'
import { ident, readCatalog, type CatalogColumn, type CatalogTable } from './db-catalog.js'
import { uniform, valueSql, type ValuePlan } from './db-shape-fill-values.js'
import { resetSequences, sealAuditChain } from './db-shape-seal.js'
import { errorCode, type Pool } from './pg.js'

/** Above this many rows a table is filled at a fraction, and migration timings scale by it. */
const FILL_MAX_ROWS = 200_000

/** Tables Seti keeps itself: the migration ledger, and the chain head the seal writes. */
const KEPT = new Set(['schema_migration', 'audit_chain'])

const BATCHES = 6

/** A required reference with no parent rows to point at: the table stays as it is. */
const NOT_NULL = '23502'
/** Text a trigger could not parse as JSON: the batch is generated again with JSON throughout. */
const BAD_TEXT = '22P02'

export interface FillOptions {
  seed?: string
  maxRows?: number
}

interface FilledTable {
  /** Rows the shape asks for, after the cap. */
  target: number
  /** Rows the table holds once filled. */
  rows: number
}

export interface FillReport {
  tables: Record<string, FilledTable>
  /** The smallest share of a table's rows that was filled; timings scale by its inverse. */
  fraction: number
}

/** Generates a column's value from the SQL of a row index. */
type Generator = (index: string) => string | null

interface Filler {
  pool: Pool
  seed: string
  maxRows: number
  /** For each filled table, its generators and the highest row index generated. */
  generators: Map<string, { columns: Map<string, Generator>; last: number }>
}

/** Parents before children; a cycle is broken where it closes. */
function parentsFirst(tables: CatalogTable[]): CatalogTable[] {
  const byName = new Map(tables.map((table) => [table.name, table]))
  const done = new Set<string>()
  const out: CatalogTable[] = []
  const visit = (table: CatalogTable, path: Set<string>) => {
    if (done.has(table.name) || path.has(table.name)) {
      return
    }
    path.add(table.name)
    for (const key of table.foreignKeys) {
      const parent = byName.get(key.table)
      if (parent) {
        visit(parent, path)
      }
    }
    done.add(table.name)
    out.push(table)
  }
  for (const table of tables) {
    visit(table, new Set())
  }
  return out
}

/** The literals a single-column CHECK allows a column, such as `kind IN ('a', 'b')`. */
function allowedValues(table: CatalogTable, column: string): string[] | null {
  const check = table.checks.find(
    (c) => c.columns.length === 1 && c.columns[0] === column && c.literals.length > 0 && !c.expression.includes('~'),
  )
  return check?.literals ?? null
}

/** One column of each unique key gets a value per row, unless every column is a reference. */
function uniqueColumns(table: CatalogTable, shape: DbShapeTable): Set<string> {
  const referencing = new Set(table.foreignKeys.flatMap((key) => key.columns))
  const unique = new Set<string>()
  for (const key of table.uniques) {
    const free = key.find((name) => {
      const column = table.columns.find((c) => c.name === name)
      return (
        column !== undefined &&
        !referencing.has(name) &&
        allowedValues(table, name) === null &&
        shape.columns[name]?.values === undefined &&
        !['boolean', 'json', 'jsonb'].includes(column.type)
      )
    })
    if (free !== undefined) {
      unique.add(free)
    }
  }
  return unique
}

/** Generators for a table's columns: references follow their parent, the rest their shape. */
function generatorsFor(filler: Filler, table: CatalogTable, shape: DbShapeTable, forceJson: boolean) {
  const unique = uniqueColumns(table, shape)
  const columns = new Map<string, Generator>()
  let radix = 1
  for (const key of table.foreignKeys) {
    const parent = filler.generators.get(key.table)
    if (key.table === table.name || parent === undefined || parent.last === 0) {
      continue
    }
    const span = radix
    const index = (i: string) => `(1 + ((${i} - 1) / ${String(span)}) % ${String(parent.last)})`
    const nullable = key.columns.every((name) => table.columns.find((c) => c.name === name)?.nullable === true)
    const nulls = nullable ? (shape.columns[key.columns[0] ?? '']?.nulls ?? 0) : 0
    const site = { seed: filler.seed, table: table.name, column: key.columns.join('+') }
    key.columns.forEach((name, n) => {
      const parentColumn = parent.columns.get(key.refColumns[n] ?? '')
      if (parentColumn !== undefined && !columns.has(name)) {
        columns.set(name, (i) =>
          nulls === 0
            ? parentColumn(index(i))
            : `CASE WHEN ${uniform({ ...site, index: i }, 'null')} < ${String(nulls)} THEN NULL ELSE ${parentColumn(index(i)) ?? 'NULL'} END`,
        )
      }
    })
    radix = Math.min(radix * parent.last, 1e15)
  }
  const references = new Set(table.foreignKeys.flatMap((key) => key.columns))
  for (const column of table.columns) {
    if (columns.has(column.name) || column.generated) {
      continue
    }
    if (references.has(column.name)) {
      columns.set(column.name, () => (column.nullable ? 'NULL' : null))
      continue
    }
    const plan: ValuePlan = { unique: unique.has(column.name), allowed: allowedValues(table, column.name), forceJson }
    const site = { seed: filler.seed, table: table.name, column: column.name }
    columns.set(column.name, (index) => valueSql({ ...site, index }, column, shape.columns[column.name], plan))
  }
  return columns
}

/** The WHERE that keeps rows every CHECK and reference accepts; left-out columns take defaults. */
function acceptedBy(table: CatalogTable, generated: Set<string>): string {
  const checks = table.checks
    .filter((check) => check.columns.every((column) => generated.has(column)))
    .map((check) => `(${check.expression}) IS NOT FALSE`)
  const keys = table.foreignKeys
    .filter((key) => key.table !== table.name && key.columns.every((column) => generated.has(column)))
    .map((key) => {
      const nulls = key.columns.map((c) => `g.${ident(c)} IS NULL`)
      const same = key.columns.map((c, n) => `p.${ident(key.refColumns[n] ?? '')} = g.${ident(c)}`)
      return `(${nulls.join(' OR ')} OR EXISTS (SELECT 1 FROM ${ident(key.table)} p WHERE ${same.join(' AND ')}))`
    })
  const all = [...checks, ...keys]
  return all.length === 0 ? 'true' : all.join(' AND ')
}

const SAFE_TYPE = /^[a-z][a-z0-9 _[\]]*$/

/** One batch of rows to insert: row indexes `from` to `to`, at most `limit` of them kept. */
interface Batch {
  gens: Map<string, Generator>
  from: number
  to: number
  limit: number
}

async function insertBatch(filler: Filler, table: CatalogTable, batch: Batch): Promise<number> {
  const chosen = table.columns
    .map((column): [CatalogColumn, string | null] => [column, batch.gens.get(column.name)?.('i') ?? null])
    .filter((pair): pair is [CatalogColumn, string] => pair[1] !== null && SAFE_TYPE.test(pair[0].type))
  const names = chosen.map(([column]) => ident(column.name))
  const values = chosen.map(([column, sql]) => `(${sql})::${column.type} AS ${ident(column.name)}`)
  const result = await filler.pool.unsafe(
    `INSERT INTO ${ident(table.name)} (${names.join(', ')}) OVERRIDING SYSTEM VALUE
    SELECT ${names.join(', ')} FROM (SELECT ${values.join(', ')} FROM generate_series($1::bigint, $2::bigint) AS i) AS g
    WHERE ${acceptedBy(table, new Set(chosen.map(([column]) => column.name)))} LIMIT $3 ON CONFLICT DO NOTHING`,
    [batch.from, batch.to, batch.limit],
  )
  return result.count
}

async function fillTable(filler: Filler, table: CatalogTable, shape: DbShapeTable): Promise<FilledTable> {
  const target = Math.min(shape.rows, filler.maxRows)
  const [held] = await filler.pool.unsafe<{ n: number }[]>(`SELECT count(*) AS n FROM ${ident(table.name)}`)
  let rows = held?.n ?? 0
  let gens = generatorsFor(filler, table, shape, false)
  let next = 1
  for (let batch = 0; batch < BATCHES && rows < target; batch++) {
    const size = Math.ceil((target - rows) * 1.5) + 8
    const range = { from: next, to: next + size - 1, limit: target - rows }
    const added = await insertBatch(filler, table, { gens, ...range }).catch(async (e: unknown) => {
      if (errorCode(e) === NOT_NULL) {
        return null
      }
      if (errorCode(e) !== BAD_TEXT) {
        throw e
      }
      gens = generatorsFor(filler, table, shape, true)
      return insertBatch(filler, table, { gens, ...range })
    })
    if (added === null) {
      break
    }
    rows += added
    next += size
  }
  filler.generators.set(table.name, { columns: gens, last: next - 1 })
  return { target, rows }
}

/** Fills a database at the shape's migration with synthetic rows that the seed decides. */
export async function fillToShape(pool: Pool, shape: DbShape, options: FillOptions = {}): Promise<FillReport> {
  const catalog = await readCatalog(pool)
  const filler: Filler = {
    pool,
    seed: options.seed ?? 'seti',
    maxRows: options.maxRows ?? FILL_MAX_ROWS,
    generators: new Map(),
  }
  const tables: Record<string, FilledTable> = {}
  let fraction = 1
  for (const table of parentsFirst(catalog)) {
    const wanted = shape.tables[table.name]
    if (wanted === undefined || wanted.rows === 0 || KEPT.has(table.name)) {
      continue
    }
    tables[table.name] = await fillTable(filler, table, wanted)
    fraction = Math.min(fraction, Math.min(wanted.rows, filler.maxRows) / wanted.rows)
  }
  await sealAuditChain(pool)
  await resetSequences(pool, catalog)
  return { tables, fraction }
}
