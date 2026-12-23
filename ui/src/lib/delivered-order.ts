import type { WireRow } from '@seti/shared'

/** The loaded row a queued prompt the agent took belongs after, if it moves at all. */
function deliveredAfter(row: WireRow, loaded: ReadonlySet<number>): number | null {
  if (row.kind !== 'prompt' || row.payload.queued !== 'delivered') {
    return null
  }
  const after = row.payload.delivered_after
  return after !== undefined && after > row.id && loaded.has(after) ? after : null
}

/**
 * Rows in the order the agent read them: a queued prompt it took shows right after the row that
 * was latest then, behind any placed there before it; one whose row is not loaded keeps its id.
 * Returns `rows` itself when nothing moves.
 */
export function inDeliveredOrder(rows: readonly WireRow[]): readonly WireRow[] {
  const loaded = new Set(rows.map((row) => row.id))
  const movers = new Map<number, WireRow[]>()
  for (const row of rows) {
    const after = deliveredAfter(row, loaded)
    if (after !== null) {
      movers.set(after, [...(movers.get(after) ?? []), row])
    }
  }
  if (movers.size === 0) {
    return rows
  }
  const moved = new Set([...movers.values()].flat())
  const ordered: WireRow[] = []
  const place = (row: WireRow) => {
    ordered.push(row)
    for (const follower of movers.get(row.id) ?? []) {
      place(follower)
    }
  }
  for (const row of rows) {
    if (!moved.has(row)) {
      place(row)
    }
  }
  return ordered
}
