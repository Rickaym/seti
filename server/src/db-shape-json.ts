import type { DbShapeColumn } from '@seti/shared'
import { percentile95, rounded } from './db-shape-numbers.js'
import { wordShaped } from './db-shape-words.js'
import type { Db } from './pg.js'

/** Rows read to measure depth and array lengths; the keys and shares count every row. */
const SAMPLE_ROWS = 200
const SAMPLE_MAX_BYTES = 1024 * 1024

/** How deep a parsed value nests and the longest array in it. */
function measure(value: unknown): { depth: number; array: number } {
  if (typeof value !== 'object' || value === null) {
    return { depth: 0, array: 0 }
  }
  const children: unknown[] = Array.isArray(value) ? value : Object.values(value)
  let depth = 0
  let array = Array.isArray(value) ? value.length : 0
  for (const child of children) {
    const inner = measure(child)
    depth = Math.max(depth, inner.depth)
    array = Math.max(array, inner.array)
  }
  return { depth: depth + 1, array }
}

function sampled(texts: string[]): { depth: number[]; array: number[] } {
  const depth: number[] = []
  const array: number[] = []
  for (const text of texts) {
    try {
      const found = measure(JSON.parse(text))
      depth.push(found.depth)
      array.push(found.array)
    } catch {
      continue
    }
  }
  return { depth, array }
}

/** A JSON column's key skeleton: top-level keys that are Seti's words by share, the rest as `*`. */
export async function describeJson(
  db: Db,
  from: string,
  share: number,
  words: ReadonlySet<string>,
): Promise<NonNullable<DbShapeColumn['json']>> {
  const objects = `(SELECT CASE WHEN v::text IS JSON OBJECT THEN v::text::json END AS o FROM ${from}) AS j`
  const counted = await db.unsafe<{ key: string; n: number }[]>(
    `SELECT k AS key, count(*) AS n FROM ${objects}, json_object_keys(j.o) AS k GROUP BY k`,
  )
  const known = counted.filter((row) => words.has(row.key) && wordShaped(row.key))
  const [totals] = await db.unsafe<{ objects: number; others: number }[]>(
    `SELECT count(o) AS objects, count(*) FILTER (WHERE EXISTS (
      SELECT 1 FROM json_object_keys(j.o) AS k WHERE k <> ALL($1::text[]))) AS others FROM ${objects}`,
    [known.map((row) => row.key)],
  )
  const keys: Record<string, number> = {}
  const objectCount = totals?.objects ?? 0
  if (objectCount > 0) {
    for (const row of known) {
      keys[row.key] = rounded(row.n / objectCount)
    }
    if ((totals?.others ?? 0) > 0) {
      keys['*'] = rounded((totals?.others ?? 0) / objectCount)
    }
  }
  const sample = await db.unsafe<{ v: string }[]>(
    `SELECT v::text AS v FROM ${from} WHERE (v::text IS JSON OBJECT OR v::text IS JSON ARRAY)
      AND octet_length(v::text) <= ${String(SAMPLE_MAX_BYTES)} LIMIT ${String(SAMPLE_ROWS)}`,
  )
  const measured = sampled(sample.map((row) => row.v))
  return {
    share: rounded(share),
    keys,
    depth_p95: percentile95(measured.depth),
    array_p95: rounded(percentile95(measured.array)),
  }
}
