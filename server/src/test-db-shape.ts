import type postgres from 'postgres'
import { ident, readCatalog, type CatalogColumn, type CatalogTable } from './db-catalog.js'
import { errorCode, type Db, type Pool } from './pg.js'

type Tx = postgres.TransactionSql<Record<'bigint', number>>

/** Personal data and secret-shaped text a shape must never repeat, one per seeded row. */
export const ADVERSARIAL = [
  'ada.lovelace@example.org',
  'build-07.corp.example.net',
  '/home/ada/projects/payroll/ledger.csv',
  'sk-shape-test-0000-not-a-real-key',
  'Ada Lovelace',
  'please wire the quarterly payroll to account 4410',
  'api.github.com',
  'adalovelace',
  '2026-12-13T03:46:05.123Z',
]

/** The text a row holds in every text column: low cardinality first, then one value per row. */
export const adversarialText = (row: number) =>
  row < ADVERSARIAL.length ? (ADVERSARIAL[row] ?? '') : `${ADVERSARIAL[row % ADVERSARIAL.length] ?? ''} ${String(row)}`

const uuid = (row: number) => `00000000-0000-4000-8000-${String(row).padStart(12, '0')}`

interface Typed {
  value: string | null
  cast: string
}

const ARRAY_CASTS: Record<string, string> = { int4: 'integer', int8: 'bigint', int2: 'smallint' }

/** A value of the column's type built from the row's adversarial text, with its SQL cast. */
function valueFor(column: CatalogColumn, row: number, text: string): Typed {
  const number = String(row + 1)
  const json = JSON.stringify({ [text]: text, nested: { email: text, list: [text, text] } })
  const byType: Record<string, Typed> = {
    integer: { value: number, cast: 'integer' },
    bigint: { value: number, cast: 'bigint' },
    smallint: { value: number, cast: 'smallint' },
    real: { value: `${number}.5`, cast: 'real' },
    'double precision': { value: `${number}.5`, cast: 'double precision' },
    numeric: { value: `${number}.5`, cast: 'numeric' },
    boolean: { value: row % 2 === 0 ? 'true' : 'false', cast: 'boolean' },
    json: { value: json, cast: 'json' },
    jsonb: { value: json, cast: 'jsonb' },
    bytea: { value: `\\x${Buffer.from(text).toString('hex')}`, cast: 'bytea' },
    uuid: { value: uuid(row), cast: 'uuid' },
  }
  if (column.type.endsWith('[]')) {
    const element = column.type.slice(0, -2)
    const item = element === 'text' ? JSON.stringify(text) : number
    return { value: `{${item}}`, cast: `${ARRAY_CASTS[element] ?? element}[]` }
  }
  return byType[column.type] ?? { value: text, cast: 'text' }
}

/** Parents before children, so a child row finds the parent row its key names. */
function ordered(tables: CatalogTable[]): CatalogTable[] {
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

async function generatedColumns(db: Db): Promise<Set<string>> {
  const rows = await db<{ name: string }[]>`SELECT table_name || '.' || column_name AS name
    FROM information_schema.columns WHERE table_schema = current_schema()
      AND (is_generated = 'ALWAYS' OR data_type = 'tsvector')`
  return new Set(rows.map((row) => row.name))
}

interface Check {
  columns: string[]
  literals: string[]
}

type Override = Record<string, string | null>

/** The CHECK constraints by name, with the columns and text literals each names. */
async function readChecks(db: Db): Promise<Map<string, Check>> {
  const rows = await db<{ name: string; columns: string[]; def: string }[]>`
    SELECT con.conname AS name, pg_get_constraintdef(con.oid) AS def,
      ARRAY(SELECT a.attname::text FROM unnest(con.conkey) AS k(num)
        JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k.num) AS columns
    FROM pg_constraint con
    WHERE con.contype = 'c' AND con.connamespace = current_schema()::regnamespace`
  const literals = (def: string) => [...def.matchAll(/'([^']*)'::text/g)].map((m) => m[1] ?? '')
  return new Map(rows.map((row) => [row.name, { columns: row.columns, literals: literals(row.def) }]))
}

/** The values to try, in order, for the columns of a CHECK a row broke. */
const candidates = (check: Check): Override[] => [
  ...check.literals.flatMap((literal) => check.columns.map((column) => ({ [column]: literal }))),
  ...check.columns.map((column) => ({ [column]: null })),
]

const constraintOf = (e: unknown) =>
  typeof e === 'object' && e !== null && 'constraint_name' in e && typeof e.constraint_name === 'string'
    ? e.constraint_name
    : null

interface Insert {
  table: string
  columns: CatalogColumn[]
  /** Columns a foreign key reads, which keep the plain text their parent row holds. */
  keys: Set<string>
  row: number
}

/** The columns a row sets by hand, and whether its text goes in as JSON a trigger can parse. */
interface Plan {
  override: Override
  jsonText: boolean
}

async function tryInsert(db: Tx, insert: Insert, plan: Plan): Promise<unknown> {
  const raw = adversarialText(insert.row)
  const json = JSON.stringify({ type: raw, [raw]: raw })
  const values = insert.columns.map((column): Typed => {
    const own = valueFor(column, insert.row, plan.jsonText && !insert.keys.has(column.name) ? json : raw)
    return column.name in plan.override ? { value: plan.override[column.name] ?? null, cast: own.cast } : own
  })
  const names = insert.columns.map((c) => ident(c.name)).join(', ')
  const placeholders = values.map((v, i) => `$${String(i + 1)}::${v.cast}`).join(', ')
  const statement = `INSERT INTO ${ident(insert.table)} (${names}) OVERRIDING SYSTEM VALUE VALUES (${placeholders})`
  return db
    .savepoint(async (sp) =>
      sp.unsafe(
        statement,
        values.map((v) => v.value),
      ),
    )
    .then(() => null)
    .catch((e: unknown) => e)
}

/** Inserts one row, giving the columns of each CHECK it breaks that CHECK's literals or null. */
async function insertRow(db: Tx, insert: Insert, checks: Map<string, Check>, start: Plan): Promise<Plan | null> {
  const tried = new Map<string, number>()
  let plan = start
  let last = ''
  for (let attempt = 0; attempt < 24; attempt++) {
    const failure = await tryInsert(db, insert, plan)
    if (failure === null) {
      return plan
    }
    if (errorCode(failure) === '22P02' && !plan.jsonText) {
      plan = { ...plan, jsonText: true }
      continue
    }
    const name = checks.has(constraintOf(failure) ?? '') ? (constraintOf(failure) ?? '') : last
    const check = checks.get(name)
    const next = check === undefined ? undefined : candidates(check)[tried.get(name) ?? 0]
    if (check === undefined || next === undefined) {
      return null
    }
    last = name
    tried.set(name, (tried.get(name) ?? 0) + 1)
    const kept = Object.entries(plan.override).filter(([column]) => !check.columns.includes(column))
    plan = { ...plan, override: { ...Object.fromEntries(kept), ...next } }
  }
  return null
}

/** Inserts rows `from` to `to` into every table that takes them, adversarial text everywhere. */
export async function seedAdversarial(pool: Pool, from: number, to: number): Promise<Set<string>> {
  const filled = new Set<string>()
  const skipped = await generatedColumns(pool)
  const checks = await readChecks(pool)
  for (const table of ordered(await readCatalog(pool))) {
    const columns = table.columns.filter((column) => !skipped.has(`${table.name}.${column.name}`))
    const keys = new Set(table.foreignKeys.flatMap((key) => key.columns))
    // One transaction per table keeps the locks it holds to that table and its indexes.
    await pool.begin(async (tx) => {
      let plan: Plan = { override: {}, jsonText: false }
      for (let row = from; row < to; row++) {
        const used = await insertRow(tx, { table: table.name, columns, keys, row }, checks, plan)
        if (used !== null) {
          plan = used
          filled.add(table.name)
        }
      }
    })
  }
  return filled
}
