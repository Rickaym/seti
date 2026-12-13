import type { DbShapeColumn, TimeFormat } from '@seti/shared'
import type { CatalogColumn } from './db-catalog.js'

/** The longest value the filler writes, so one huge outlier cannot fill a CI runner's disk. */
const MAX_VALUE_BYTES = 64 * 1024
const MAX_ITEMS = 50
const MAX_JSON_KEYS = 40

/** Where a value is generated: the seed, the table, the column and the SQL of the row index. */
export interface ValueSite {
  seed: string
  table: string
  column: string
  index: string
}

/** How one column is filled: unique per row, limited to a CHECK's literals, JSON forced. */
export interface ValuePlan {
  unique: boolean
  allowed: string[] | null
  forceJson: boolean
}

const literal = (text: string) => `'${text.replaceAll("'", "''")}'`

/** A uniform number in [0, 1) that the seed, the site, a salt and the row index decide. */
export const uniform = (site: ValueSite, salt: string) =>
  `(('x' || substr(${hex(site, salt)}, 1, 8))::bit(32)::bigint / 4294967296.0)`

/** 32 hex digits that the seed, the site, a salt and the row index decide. */
function hex(site: ValueSite, salt: string): string {
  const prefix = literal([site.seed, ':', site.table, '.', site.column, ':', salt, ':'].join(''))
  return `md5(${prefix} || ${site.index})`
}

/** One of several SQL values by share, the last taking whatever share is left. */
function pick(site: ValueSite, salt: string, choices: [string, number][]): string {
  if (choices.length === 1) {
    return choices[0]?.[0] ?? 'NULL'
  }
  let cumulative = 0
  const arms = choices.slice(0, -1).map(([value, share]) => {
    cumulative += share
    return `WHEN ${uniform(site, salt)} < ${String(cumulative)} THEN ${value}`
  })
  return `CASE ${arms.join(' ')} ELSE ${choices.at(-1)?.[0] ?? 'NULL'} END`
}

/** A length drawn from a spread: half below the median, most below the 95th percentile. */
function lengthOf(site: ValueSite, spread: DbShapeColumn['bytes'], cap: number): string {
  const p50 = Math.min(spread?.p50 ?? 16, cap)
  const p95 = Math.max(p50, Math.min(spread?.p95 ?? p50, cap))
  const max = Math.max(p95, Math.min(spread?.max ?? p95, cap))
  const within = (low: number, high: number) =>
    `${String(low)} + floor(${uniform(site, 'len2')} * ${String(high - low + 1)})`
  return `(${pick(site, 'len', [
    [within(Math.min(1, p50), p50), 0.5],
    [within(p50, p95), 0.45],
    [within(p95, max), 0.05],
  ])})::int`
}

const textOf = (site: ValueSite, length: string) =>
  `substr(repeat(${hex(site, 'text')}, (${length} / 32 + 1)::int), 1, ${length})`

const TIME = (site: ValueSite) => `(timestamp '2025-01-01' + make_interval(secs => ${site.index} * 7))`

const TIME_SQL: Record<TimeFormat, (t: string) => string> = {
  iso_ms_z: (t) => `to_char(${t}, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`,
  iso_s_z: (t) => `to_char(${t}, 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`,
  iso_us_z: (t) => `to_char(${t}, 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
  iso_offset: (t) => `to_char(${t}, 'YYYY-MM-DD"T"HH24:MI:SS"+00:00"')`,
  iso_local: (t) => `to_char(${t}, 'YYYY-MM-DD"T"HH24:MI:SS')`,
  sql: (t) => `to_char(${t}, 'YYYY-MM-DD HH24:MI:SS')`,
  date: (t) => `to_char(${t}, 'YYYY-MM-DD')`,
  epoch_ms: (t) => `(extract(epoch FROM ${t}) * 1000)::bigint::text`,
  epoch_s: (t) => `extract(epoch FROM ${t})::bigint::text`,
}

function timeOf(site: ValueSite, formats: NonNullable<DbShapeColumn['formats']>, plain: string): string {
  const choices = Object.entries(formats).map(([format, share]): [string, number] => [
    format === 'other' ? plain : TIME_SQL[format as TimeFormat](TIME(site)),
    share,
  ])
  return pick(site, 'format', choices)
}

/** Known values by share, and the rest as `legacy_<n>` or, under a CHECK, its other literals. */
function enumOf(site: ValueSite, shape: DbShapeColumn, allowed: string[] | null): string | null {
  const known = Object.entries(shape.values ?? {}).filter(([value]) => allowed?.includes(value) ?? true)
  const others = allowed
    ? allowed.filter((value) => !known.some(([k]) => k === value))
    : Array.from({ length: shape.other_values ?? 0 }, (_, i) => `legacy_${String(i + 1)}`)
  const rest = Math.max(0, 1 - known.reduce((sum, [, share]) => sum + share, 0))
  const choices: [string, number][] = known.map(([value, share]) => [literal(value), share])
  const spare = others.map((value): [string, number] => [literal(value), rest / others.length])
  const all = rest > 0.0001 && spare.length > 0 ? [...choices, ...spare] : choices
  if (all.length === 0) {
    return allowed?.[0] === undefined ? null : literal(allowed[0])
  }
  return pick(site, 'value', all)
}

type JsonShape = NonNullable<DbShapeColumn['json']>

/** The key-value pairs of a JSON object: each key by its share, other keys as one padded key. */
function jsonPairs(site: ValueSite, json: JsonShape, bytes: DbShapeColumn['bytes']): string[] {
  return Object.entries(json.keys)
    .slice(0, MAX_JSON_KEYS)
    .map(([key, share]) => {
      const other = key === '*'
      const value = other ? textOf(site, lengthOf(site, bytes, MAX_VALUE_BYTES)) : `substr(${hex(site, key)}, 1, 8)`
      const present = uniform(site, ['key', key].join(':'))
      return `${literal(other ? 'k_other' : key)}, CASE WHEN ${present} < ${String(share)} THEN ${value} END`
    })
}

/** A nested object and an array, so the value reaches the shape's depth and array length. */
function jsonExtras(site: ValueSite, json: JsonShape): string[] {
  let nested = `jsonb_build_object('leaf', ${site.index})`
  for (let level = 2; level < json.depth_p95; level++) {
    nested = `jsonb_build_object('n', ${nested})`
  }
  const items = String(Math.min(json.array_p95, MAX_ITEMS))
  return [
    ...(json.depth_p95 > 1 ? [`'n', ${nested}`] : []),
    ...(json.array_p95 > 0 ? [`'a', to_jsonb(array_fill(1, ARRAY[${items}]))`] : []),
  ]
}

/** A JSON object with Seti's keys by share and others under `*`, or an array when it has no keys. */
function jsonOf(site: ValueSite, shape: DbShapeColumn): string {
  const json = shape.json ?? { share: 1, keys: {}, depth_p95: 1, array_p95: 0 }
  if (Object.keys(json.keys).length === 0 && json.array_p95 > 0) {
    const items = lengthOf(site, { p50: 1, p95: json.array_p95, max: json.array_p95 }, MAX_ITEMS)
    return `to_jsonb(array_fill(substr(${hex(site, 'item')}, 1, 8), ARRAY[${items}]))`
  }
  const all = [...jsonPairs(site, json, shape.bytes), ...jsonExtras(site, json)]
  return `jsonb_strip_nulls(jsonb_build_object(${all.length === 0 ? "'k', 1" : all.join(', ')}))`
}

function textValue(site: ValueSite, shape: DbShapeColumn | undefined, plan: ValuePlan): string | null {
  if (plan.unique && shape?.values === undefined) {
    const prefix = literal([site.column, '-'].join(''))
    return `${prefix} || ${site.index}`
  }
  if (shape === undefined) {
    return plan.allowed === null
      ? textOf(site, '16')
      : enumOf(site, { type: 'text', nulls: 0, distinct: 0 }, plan.allowed)
  }
  if (shape.values !== undefined || shape.other_values !== undefined || plan.allowed !== null) {
    return enumOf(site, shape, plan.allowed)
  }
  const bytes = shape.bytes
  if (bytes !== undefined && bytes.p50 === bytes.max && [32, 40, 64].includes(bytes.max)) {
    return `substr(encode(sha256(convert_to(${hex(site, 'digest')}, 'UTF8')), 'hex'), 1, ${String(bytes.max)})`
  }
  const plain = textOf(site, lengthOf(site, bytes, MAX_VALUE_BYTES))
  if (shape.json !== undefined) {
    const share = plan.forceJson ? 1 : shape.json.share
    return `CASE WHEN ${uniform(site, 'json')} < ${String(share)} THEN ${jsonOf(site, shape)}::text ELSE ${plain} END`
  }
  return shape.formats === undefined ? plain : timeOf(site, shape.formats, plain)
}

const INT_LIMITS: Record<string, number> = { smallint: 32_767, integer: 2_147_483_647, bigint: 9e15 }

/** A number spread evenly over orders of magnitude between the shape's powers of ten. */
function numberValue(site: ValueSite, column: CatalogColumn, shape: DbShapeColumn | undefined, unique: boolean) {
  const limit = INT_LIMITS[column.type]
  if (unique || shape?.range === undefined) {
    return site.index
  }
  const clamp = (n: number) => (limit === undefined ? n : Math.max(-limit, Math.min(limit, n)))
  const min = clamp(shape.range.min)
  const max = clamp(shape.range.max)
  const spread = `exp(${uniform(site, 'number')} * ln(${String(max - min + 1)}))`
  return limit === undefined ? `${String(min)} - 1 + ${spread}` : `${String(min)} - 1 + floor(${spread})`
}

function arrayValue(site: ValueSite, column: CatalogColumn, shape: DbShapeColumn | undefined): string | null {
  const items = lengthOf(site, shape?.items, MAX_ITEMS)
  const element = column.type.slice(0, -2)
  if (element === 'text') {
    return `array_fill(substr(${hex(site, 'item')}, 1, 8), ARRAY[${items}])`
  }
  return ['int2', 'int4', 'int8'].includes(element) ? `array_fill(1::${element}, ARRAY[${items}])` : null
}

/** The SQL that generates a column's value for the row at `site.index`, or null to leave it out. */
export function valueSql(
  site: ValueSite,
  column: CatalogColumn,
  shape: DbShapeColumn | undefined,
  plan: ValuePlan,
): string | null {
  const value = rawValue(site, column, shape, plan)
  if (value === null || !column.nullable || plan.unique || (shape?.nulls ?? 0) === 0) {
    return value
  }
  return `CASE WHEN ${uniform(site, 'null')} < ${String(shape?.nulls ?? 0)} THEN NULL ELSE ${value} END`
}

const TEXT_TYPES = new Set(['text', 'character varying', 'character'])
const NUMBER_TYPES = new Set(['smallint', 'integer', 'bigint', 'real', 'double precision', 'numeric'])

type Builder = (site: ValueSite, column: CatalogColumn, shape: DbShapeColumn | undefined) => string | null

const BUILDERS: Record<string, Builder> = {
  boolean: (site, _column, shape) => `${uniform(site, 'bool')} < ${String(shape?.true_share ?? 0.5)}`,
  json: (site, _column, shape) => (shape === undefined ? `'{}'` : jsonOf(site, shape)),
  jsonb: (site, _column, shape) => (shape === undefined ? `'{}'` : jsonOf(site, shape)),
  bytea: (site, _column, shape) => {
    const length = lengthOf(site, shape?.bytes, MAX_VALUE_BYTES)
    return `decode(repeat(${hex(site, 'bytes')}, (${length} / 16 + 1)::int), 'hex')`
  },
  uuid: (site) => `${hex(site, 'uuid')}::uuid`,
  tsvector: (site) => `to_tsvector('simple', ${hex(site, 'words')})`,
}

function rawValue(site: ValueSite, column: CatalogColumn, shape: DbShapeColumn | undefined, plan: ValuePlan) {
  if (column.type.endsWith('[]')) {
    return arrayValue(site, column, shape)
  }
  if (TEXT_TYPES.has(column.type)) {
    return textValue(site, shape, plan)
  }
  if (NUMBER_TYPES.has(column.type)) {
    return numberValue(site, column, shape, plan.unique)
  }
  return BUILDERS[column.type]?.(site, column, shape) ?? null
}
