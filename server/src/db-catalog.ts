import type { Db } from './pg.js'

/** A column as the catalog states it: its type and whether it may be null. */
export interface CatalogColumn {
  name: string
  type: string
  nullable: boolean
  /** A generated column, which takes no value of its own. */
  generated: boolean
  /** Whether its default draws from a sequence, as an identity or serial column does. */
  sequence: boolean
  /** The default expression as the catalog prints it, such as `'[]'::text`; null for none. */
  default: string | null
}

/** A foreign key from `columns` of one table to `refColumns` of `table`. */
export interface CatalogForeignKey {
  columns: string[]
  table: string
  refColumns: string[]
}

/** A CHECK constraint: the columns it reads, its expression and the text literals it names. */
export interface CatalogCheck {
  name: string
  columns: string[]
  expression: string
  literals: string[]
}

export interface CatalogTable {
  name: string
  columns: CatalogColumn[]
  foreignKeys: CatalogForeignKey[]
  checks: CatalogCheck[]
  /** The column sets of its primary key and unique indexes. */
  uniques: string[][]
}

const SAFE_IDENTIFIER = /^[a-z_][a-z0-9_]*$/

/** A double-quoted identifier, refused unless it is a plain lowercase name. */
export function ident(name: string): string {
  if (!SAFE_IDENTIFIER.test(name)) {
    throw new Error(`Refusing an identifier that is not a plain lowercase name: ${name.slice(0, 64)}`)
  }
  return `"${name}"`
}

/** The names of `con.conkey` or `confkey`, in key order, as SQL over `pg_constraint con`. */
const keyNames = (keys: 'conkey' | 'confkey', rel: 'conrelid' | 'confrelid') => `ARRAY(
  SELECT a.attname::text FROM unnest(con.${keys}) WITH ORDINALITY k(num, i)
  JOIN pg_attribute a ON a.attrelid = con.${rel} AND a.attnum = k.num ORDER BY k.i)`

interface Rows {
  columns: (Omit<CatalogColumn, 'type'> & { table: string; type: string })[]
  keys: { table: string; columns: string[]; ref_table: string; ref_columns: string[] }[]
  checks: { table: string; name: string; columns: string[]; def: string }[]
  uniques: { table: string; columns: string[] }[]
}

async function readRows(db: Db): Promise<Rows> {
  const columns = await db<Rows['columns']>`
    SELECT c.table_name AS table, c.column_name AS name,
      CASE WHEN c.data_type = 'ARRAY' THEN substr(c.udt_name, 2) || '[]' ELSE c.data_type END AS type,
      c.is_nullable = 'YES' AS nullable, c.is_generated = 'ALWAYS' AS generated,
      (c.is_identity = 'YES' OR COALESCE(c.column_default, '') LIKE 'nextval(%') AS sequence,
      c.column_default AS default
    FROM information_schema.columns c
    JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
    WHERE c.table_schema = current_schema() AND t.table_type = 'BASE TABLE'
    ORDER BY c.table_name, c.ordinal_position`
  const constraints = `SELECT src.relname AS table, ref.relname AS ref_table, con.conname AS name,
      pg_get_constraintdef(con.oid) AS def, ${keyNames('conkey', 'conrelid')} AS columns,
      ${keyNames('confkey', 'confrelid')} AS ref_columns
    FROM pg_constraint con JOIN pg_class src ON src.oid = con.conrelid
    LEFT JOIN pg_class ref ON ref.oid = con.confrelid
    WHERE con.contype = $1 AND src.relnamespace = current_schema()::regnamespace
    ORDER BY src.relname, con.conname`
  const uniques = await db<Rows['uniques']>`
    SELECT t.relname AS table, ARRAY(SELECT a.attname::text FROM unnest(i.indkey) WITH ORDINALITY k(num, n)
      JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.num ORDER BY k.n) AS columns
    FROM pg_index i JOIN pg_class t ON t.oid = i.indrelid
    WHERE i.indisunique AND t.relnamespace = current_schema()::regnamespace`
  return {
    columns,
    keys: await db.unsafe<Rows['keys']>(constraints, ['f']),
    checks: await db.unsafe<Rows['checks']>(constraints, ['c']),
    uniques,
  }
}

/** The text literals a CHECK names, such as the allowed values of `kind IN ('a', 'b')`. */
const literalsOf = (def: string) => [...def.matchAll(/'([^']*)'::text/g)].map((m) => m[1] ?? '')

/** The base tables of the connection's current schema with their columns and constraints. */
export async function readCatalog(db: Db): Promise<CatalogTable[]> {
  const rows = await readRows(db)
  const tables = new Map<string, CatalogTable>()
  for (const { table: name, ...column } of rows.columns) {
    const table = tables.get(name) ?? { name, columns: [], foreignKeys: [], checks: [], uniques: [] }
    table.columns.push({ ...column, type: column.type.toLowerCase() })
    tables.set(name, table)
  }
  for (const key of rows.keys) {
    tables.get(key.table)?.foreignKeys.push({ columns: key.columns, table: key.ref_table, refColumns: key.ref_columns })
  }
  for (const check of rows.checks) {
    const expression = check.def.replace(/^CHECK /, '').replace(/ NOT VALID$/, '')
    tables
      .get(check.table)
      ?.checks.push({ name: check.name, columns: check.columns, expression, literals: literalsOf(check.def) })
  }
  for (const unique of rows.uniques) {
    tables.get(unique.table)?.uniques.push(unique.columns)
  }
  return [...tables.values()]
}
