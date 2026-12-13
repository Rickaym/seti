import { TIME_FORMATS, type DbShapeColumn, type TimeFormat } from '@seti/shared'
import { ident, type CatalogColumn } from './db-catalog.js'
import { describeJson } from './db-shape-json.js'
import { powerAbove, powerBelow, rounded } from './db-shape-numbers.js'
import { wordShaped } from './db-shape-words.js'
import type { Db } from './pg.js'

/** A column with at most this many distinct values may name them, when they are Seti's words. */
export const ENUM_LIKE_MAX = 64

/** Anchored patterns for each time format; no value matches two of them. */
const TIME_PATTERNS: Record<TimeFormat, string> = {
  iso_ms_z: String.raw`^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$`,
  iso_s_z: String.raw`^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$`,
  iso_us_z: String.raw`^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.(\d{1,2}|\d{4,9})Z$`,
  iso_offset: String.raw`^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?[+-]\d\d:?\d\d$`,
  iso_local: String.raw`^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?$`,
  sql: String.raw`^\d{4}-\d\d-\d\d \d\d:\d\d(:\d\d(\.\d+)?)?([+-]\d\d(:?\d\d)?|Z| UTC)?$`,
  date: String.raw`^\d{4}-\d\d-\d\d$`,
  epoch_ms: String.raw`^1\d{12}$`,
  epoch_s: String.raw`^1\d{9}$`,
}

type Kind = 'text' | 'number' | 'boolean' | 'json' | 'bytes' | 'array' | 'other'

const KINDS: Record<string, Kind> = {
  text: 'text',
  'character varying': 'text',
  character: 'text',
  integer: 'number',
  bigint: 'number',
  smallint: 'number',
  real: 'number',
  'double precision': 'number',
  numeric: 'number',
  boolean: 'boolean',
  json: 'json',
  jsonb: 'json',
  bytea: 'bytes',
}

const kindOf = (type: string): Kind => (type.endsWith('[]') ? 'array' : (KINDS[type] ?? 'other'))

type Stats = Record<string, number | null>

/** The aggregate expressions each kind of column is read with, over a subquery column `v`. */
function aggregates(kind: Kind): string[] {
  const spread = (expr: string, name: string) => [
    `percentile_disc(0.5) WITHIN GROUP (ORDER BY ${expr}) AS ${name}_p50`,
    `percentile_disc(0.95) WITHIN GROUP (ORDER BY ${expr}) AS ${name}_p95`,
    `max(${expr}) AS ${name}_max`,
  ]
  const textual = ['count(DISTINCT md5(v::text)) AS distinct_n', ...spread('octet_length(v::text)', 'bytes')]
  const json = `count(*) FILTER (WHERE v::text IS JSON OBJECT OR v::text IS JSON ARRAY) AS json_n`
  switch (kind) {
    case 'text':
      return [
        ...textual,
        json,
        ...TIME_FORMATS.map((f, i) => `count(*) FILTER (WHERE v ~ $${String(i + 1)}) AS f_${f}`),
      ]
    case 'json':
      return [...textual, json]
    case 'number':
      return ['count(DISTINCT v) AS distinct_n', 'min(v)::float8 AS min_n', 'max(v)::float8 AS max_n']
    case 'boolean':
      return ['count(DISTINCT v) AS distinct_n', 'count(*) FILTER (WHERE v) AS true_n']
    case 'bytes':
      return ['count(DISTINCT md5(v)) AS distinct_n', ...spread('octet_length(v)', 'bytes')]
    case 'array':
      return [...textual, ...spread('cardinality(v)', 'items')]
    case 'other':
      return ['count(DISTINCT md5(v::text)) AS distinct_n']
  }
}

const num = (stats: Stats, key: string) => stats[key] ?? 0

const spreadOf = (stats: Stats, name: string) => ({
  p50: rounded(num(stats, `${name}_p50`)),
  p95: rounded(num(stats, `${name}_p95`)),
  max: rounded(num(stats, `${name}_max`)),
})

function formatsOf(stats: Stats, present: number): DbShapeColumn['formats'] {
  const counted = TIME_FORMATS.map((f) => [f, num(stats, `f_${f}`)] as const).filter(([, n]) => n > 0)
  const timed = counted.reduce((sum, [, n]) => sum + n, 0)
  if (present === 0 || timed / present < 0.5) {
    return undefined
  }
  const formats: NonNullable<DbShapeColumn['formats']> = {}
  for (const [f, n] of counted) {
    formats[f] = rounded(n / present)
  }
  if (timed < present) {
    formats.other = rounded((present - timed) / present)
  }
  return formats
}

/** Seti's words among an enum-like column's values by share, and how many values are not. */
async function valuesOf(db: Db, from: string, present: number, words: ReadonlySet<string>) {
  const rows = await db.unsafe<{ value: string; n: number }[]>(
    `SELECT v::text AS value, count(*) AS n FROM ${from} WHERE v IS NOT NULL GROUP BY v::text`,
  )
  const values: Record<string, number> = {}
  let others = 0
  for (const row of rows) {
    if (words.has(row.value) && wordShaped(row.value)) {
      values[row.value] = rounded(row.n / present)
    } else {
      others += 1
    }
  }
  return { values, others }
}

/** The column to describe, in which table, and how many rows that table has. */
export interface ColumnTarget {
  table: string
  column: CatalogColumn
  rows: number
}

/** One column described by shape only, and how many of its distinct values were counted only. */
export async function describeColumn(
  db: Db,
  target: ColumnTarget,
  words: ReadonlySet<string>,
): Promise<{ shape: DbShapeColumn; others: number }> {
  const { table, column, rows } = target
  const kind = kindOf(column.type)
  const from = `(SELECT ${ident(column.name)} AS v FROM ${ident(table)}) AS s`
  const base: DbShapeColumn = { type: column.type, nulls: 0, distinct: 0 }
  if (rows === 0) {
    return { shape: base, others: 0 }
  }
  const params = kind === 'text' ? TIME_FORMATS.map((f) => TIME_PATTERNS[f]) : []
  const [stats = {}] = await db.unsafe<Stats[]>(
    `SELECT count(*) FILTER (WHERE v IS NULL) AS nulls_n, ${aggregates(kind).join(', ')} FROM ${from}`,
    params,
  )
  const present = rows - num(stats, 'nulls_n')
  const distinct = num(stats, 'distinct_n')
  let shape: DbShapeColumn = { ...base, nulls: rounded(num(stats, 'nulls_n') / rows), distinct: rounded(distinct) }
  let others = 0
  if (kind === 'text' && distinct > 0 && distinct <= ENUM_LIKE_MAX) {
    const found = await valuesOf(db, from, present, words)
    const named = Object.keys(found.values).length > 0 ? { values: found.values } : {}
    shape = { ...shape, ...named, other_values: found.others }
    others = found.others
  }
  if (present > 0) {
    shape = { ...shape, ...spreads(kind, stats, present) }
    const jsonRows = num(stats, 'json_n')
    if (kind === 'json' || (kind === 'text' && jsonRows / present >= 0.5)) {
      shape = { ...shape, json: await describeJson(db, from, jsonRows / present, words) }
    }
  }
  return { shape, others }
}

/** What a kind of column adds beyond nulls and distinct values. */
function spreads(kind: Kind, stats: Stats, present: number): Partial<DbShapeColumn> {
  switch (kind) {
    case 'text': {
      const formats = formatsOf(stats, present)
      return { bytes: spreadOf(stats, 'bytes'), ...(formats === undefined ? {} : { formats }) }
    }
    case 'json':
    case 'bytes':
      return { bytes: spreadOf(stats, 'bytes') }
    case 'array':
      return { bytes: spreadOf(stats, 'bytes'), items: spreadOf(stats, 'items') }
    case 'number':
      return { range: { min: powerBelow(num(stats, 'min_n')), max: powerAbove(num(stats, 'max_n')) } }
    case 'boolean':
      return { true_share: rounded(num(stats, 'true_n') / present) }
    case 'other':
      return {}
  }
}
