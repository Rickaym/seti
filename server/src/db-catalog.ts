import type { Db } from './pg.js'

/** A column as the catalog states it: its type and whether it may be null. */
export interface CatalogColumn {
  name: string
  type: string
  nullable: boolean
}

/** A foreign key from `columns` of one table to `refColumns` of `table`. */
export interface CatalogForeignKey {
  columns: string[]
  table: string
  refColumns: string[]
}

export interface CatalogTable {
  name: string
  columns: CatalogColumn[]
  foreignKeys: CatalogForeignKey[]
}

const SAFE_IDENTIFIER = /^[a-z_][a-z0-9_]*$/

/** A double-quoted identifier, refused unless it is a plain lowercase name. */
export function ident(name: string): string {
  if (!SAFE_IDENTIFIER.test(name)) {
    throw new Error(`Refusing an identifier that is not a plain lowercase name: ${name.slice(0, 64)}`)
  }
  return `"${name}"`
}

/** The base tables of the connection's current schema with their columns and foreign keys. */
export async function readCatalog(db: Db): Promise<CatalogTable[]> {
  const columns = await db<{ table: string; name: string; type: string; nullable: boolean }[]>`
    SELECT c.table_name AS table, c.column_name AS name,
      CASE WHEN c.data_type = 'ARRAY' THEN substr(c.udt_name, 2) || '[]' ELSE c.data_type END AS type,
      c.is_nullable = 'YES' AS nullable
    FROM information_schema.columns c
    JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
    WHERE c.table_schema = current_schema() AND t.table_type = 'BASE TABLE'
    ORDER BY c.table_name, c.ordinal_position`
  const keys = await db<{ table: string; columns: string[]; ref_table: string; ref_columns: string[] }[]>`
    SELECT src.relname AS table, ref.relname AS ref_table,
      ARRAY(SELECT a.attname::text FROM unnest(con.conkey) WITH ORDINALITY k(num, i)
        JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k.num ORDER BY k.i) AS columns,
      ARRAY(SELECT a.attname::text FROM unnest(con.confkey) WITH ORDINALITY k(num, i)
        JOIN pg_attribute a ON a.attrelid = con.confrelid AND a.attnum = k.num ORDER BY k.i) AS ref_columns
    FROM pg_constraint con
    JOIN pg_class src ON src.oid = con.conrelid
    JOIN pg_class ref ON ref.oid = con.confrelid
    WHERE con.contype = 'f' AND src.relnamespace = current_schema()::regnamespace
    ORDER BY src.relname, con.conname`
  const tables = new Map<string, CatalogTable>()
  for (const column of columns) {
    const table = tables.get(column.table) ?? { name: column.table, columns: [], foreignKeys: [] }
    table.columns.push({ name: column.name, type: column.type.toLowerCase(), nullable: column.nullable })
    tables.set(column.table, table)
  }
  for (const key of keys) {
    tables.get(key.table)?.foreignKeys.push({ columns: key.columns, table: key.ref_table, refColumns: key.ref_columns })
  }
  return [...tables.values()]
}
