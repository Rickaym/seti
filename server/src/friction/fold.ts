import type { FrictionFields, FrictionKind, FrictionRef } from '@seti/shared'
import type { FrictionDayRow } from '../store/friction.js'

/** One signature's rows summed over a window. */
export interface Folded {
  sig: string
  kind: FrictionKind
  tool: string | null
  fields: FrictionFields
  count: number
  calls: number
  seconds: number
  days: Set<string>
  first_at: string
  last_at: string
  byDay: Map<string, number>
  refs: FrictionRef[]
}

export function fold(rows: readonly FrictionDayRow[]): Map<string, Folded> {
  const folded = new Map<string, Folded>()
  for (const row of rows) {
    const seen = folded.get(row.sig) ?? {
      sig: row.sig,
      kind: row.kind,
      tool: row.tool,
      fields: row.fields,
      count: 0,
      calls: 0,
      seconds: 0,
      days: new Set<string>(),
      first_at: row.first_at,
      last_at: row.last_at,
      byDay: new Map<string, number>(),
      refs: [],
    }
    seen.count += row.count
    seen.calls += row.calls
    seen.seconds += row.seconds
    seen.days.add(row.day)
    seen.first_at = row.first_at < seen.first_at ? row.first_at : seen.first_at
    seen.last_at = row.last_at > seen.last_at ? row.last_at : seen.last_at
    seen.byDay.set(row.day, (seen.byDay.get(row.day) ?? 0) + row.count)
    seen.refs = [...seen.refs, ...row.refs]
    folded.set(row.sig, seen)
  }
  return folded
}
