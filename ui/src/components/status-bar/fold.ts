/** A status item as its line measured it; a list of them keeps the order of the line. */
export interface FoldItem {
  key: string
  width: number
}

/** How long each item stays on its line as room runs out; mods and unknown keys fold first (0). */
const RANKS: Readonly<Record<string, number>> = {
  away: 1,
  missed: 2,
  update: 3,
  account: 4,
  ea: 5,
  resources: 6,
  disk: 6,
  memory: 6,
  push: 6,
  backup: 6,
  mcp: 6,
  channels: 6,
  api: 6,
  sandbox: 6,
  'permission-mode': 6,
}

const rankOf = (key: string): number => RANKS[key] ?? 0

/**
 * The keys to fold so the rest fit in `room` pixels: the lowest rank first and, within a rank,
 * the one furthest right, so the line keeps its order and loses its least urgent end.
 */
export function foldKeys(items: readonly FoldItem[], room: number): Set<string> {
  let total = items.reduce((sum, item) => sum + item.width, 0)
  const order = items
    .map((item, index) => ({ ...item, index, rank: rankOf(item.key) }))
    .toSorted((a, b) => (a.rank === b.rank ? b.index - a.index : a.rank - b.rank))
  const folded = new Set<string>()
  for (const item of order) {
    if (total <= room) {
      break
    }
    folded.add(item.key)
    total -= item.width
  }
  return folded
}
