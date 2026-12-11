/** A status item as the sky bar measured it; a list of them keeps the order of the bar. */
export interface FoldItem {
  key: string
  width: number
}

/** An item that never folds, such as the EA while a call is on. */
export const PINNED = Number.POSITIVE_INFINITY

/** How long each item stays in the bar as room runs out; mods and unknown keys fold first (0). */
const RANKS: Readonly<Record<string, number>> = {
  away: 1,
  missed: 2,
  update: 3,
  account: 4,
  ea: 5,
  resources: 6,
  disk: 6,
  push: 6,
  mcp: 6,
  channels: 6,
  api: 6,
  sandbox: 6,
  'permission-mode': 6,
  'needs-you': 7,
}

/** The rank of an item: a higher rank stays longer. */
export const foldRank = (key: string, pinned: ReadonlySet<string>): number =>
  pinned.has(key) ? PINNED : (RANKS[key] ?? 0)

/**
 * The keys to fold so the rest fit in `room` pixels: the lowest rank first and, within a rank,
 * the one furthest right, so the bar keeps its order and loses its least urgent end.
 */
export function foldKeys(items: readonly FoldItem[], room: number, pinned: ReadonlySet<string>): Set<string> {
  let total = items.reduce((sum, item) => sum + item.width, 0)
  const order = items
    .map((item, index) => ({ ...item, index, rank: foldRank(item.key, pinned) }))
    .toSorted((a, b) => (a.rank === b.rank ? b.index - a.index : a.rank - b.rank))
  const folded = new Set<string>()
  for (const item of order) {
    if (total <= room || item.rank === PINNED) {
      break
    }
    folded.add(item.key)
    total -= item.width
  }
  return folded
}
