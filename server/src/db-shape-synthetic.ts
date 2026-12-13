import { DB_SHAPE_FORMAT, dbShapeSchema, type DbShape, type DbShapeColumn } from '@seti/shared'
import type { CatalogColumn, CatalogTable } from './db-catalog.js'

const JSON_NAME =
  /(payload|detail|manifest|mapping|sender|setup|config|metadata|spans|state|input|warm_cache|fallback|_json)$/
const TIME_NAME = /(^at$|_at$|_since$|_until$)/
const NUMBER_TYPES = new Set(['smallint', 'integer', 'bigint', 'real', 'double precision', 'numeric'])

/** A message-like JSON column: a type key most rows hold, other keys in half of them. */
const JSON_SKELETON = { share: 1, keys: { type: 0.8, '*': 0.5 }, depth_p95: 3, array_p95: 2 }
/** A column of JSON arrays, which its `'[]'` default gives away. */
const JSON_LIST = { share: 1, keys: {}, depth_p95: 1, array_p95: 3 }

function textColumn(table: CatalogTable, column: CatalogColumn, base: DbShapeColumn): DbShapeColumn {
  const check = table.checks.find(
    (c) => c.columns.length === 1 && c.columns[0] === column.name && !c.expression.includes('~'),
  )
  const allowed = check?.literals ?? []
  const digest = table.checks.find((c) => c.columns[0] === column.name && /\{(\d+)\}\$/.test(c.expression))
  const digits = Number(/\{(\d+)\}\$/.exec(digest?.expression ?? '')?.[1] ?? 0)
  if (digits > 0) {
    return { ...base, bytes: { p50: digits, p95: digits, max: digits } }
  }
  if (allowed.length > 0) {
    const share = Number((1 / allowed.length).toPrecision(2))
    return {
      ...base,
      distinct: allowed.length,
      values: Object.fromEntries(allowed.map((v) => [v, share])),
      other_values: 0,
    }
  }
  if (TIME_NAME.test(column.name)) {
    return { ...base, bytes: { p50: 24, p95: 24, max: 24 }, formats: { iso_ms_z: 0.97, iso_s_z: 0.03 } }
  }
  if (column.default?.startsWith("'[") === true) {
    return { ...base, bytes: { p50: 40, p95: 200, max: 2000 }, json: JSON_LIST }
  }
  if (JSON_NAME.test(column.name) || column.default?.startsWith("'{") === true) {
    return { ...base, bytes: { p50: 400, p95: 4000, max: 40_000 }, json: JSON_SKELETON }
  }
  return { ...base, bytes: { p50: 24, p95: 120, max: 2000 } }
}

/**
 * Only references may be null: a shape cannot say which columns are null together, so a null
 * elsewhere would make rows no real install holds, such as a webhook channel without a secret.
 */
function columnShape(table: CatalogTable, column: CatalogColumn): DbShapeColumn {
  const reference = table.foreignKeys.some((key) => key.columns.includes(column.name))
  const base: DbShapeColumn = { type: column.type, nulls: column.nullable && reference ? 0.1 : 0, distinct: 0 }
  if (['text', 'character varying', 'character'].includes(column.type)) {
    return textColumn(table, column, base)
  }
  if (NUMBER_TYPES.has(column.type)) {
    return { ...base, range: TIME_NAME.test(column.name) ? { min: 1e12, max: 1e13 } : { min: 1, max: 1e6 } }
  }
  if (column.type === 'boolean') {
    return { ...base, true_share: 0.3 }
  }
  if (column.type === 'json' || column.type === 'jsonb') {
    return { ...base, bytes: { p50: 200, p95: 2000, max: 20_000 }, json: JSON_SKELETON }
  }
  if (column.type.endsWith('[]')) {
    return { ...base, items: { p50: 2, p95: 5, max: 10 } }
  }
  return base
}

/** A shape made from a schema alone: every table at `rows(table)` rows, values Seti's own. */
export function syntheticShape(catalog: CatalogTable[], migration: number, rows: (table: string) => number): DbShape {
  const tables: DbShape['tables'] = {}
  for (const table of catalog) {
    const columns = table.columns.filter((column) => !column.generated)
    const singleton = table.checks.some((check) => /^\(+id = 1\)+$/.test(check.expression))
    tables[table.name] = {
      rows: singleton ? 1 : rows(table.name),
      columns: Object.fromEntries(columns.map((column) => [column.name, columnShape(table, column)])),
    }
  }
  return dbShapeSchema.parse({ format: DB_SHAPE_FORMAT, migration, taken: '2026-12', tables })
}
