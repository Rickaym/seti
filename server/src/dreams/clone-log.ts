import type { DreamCloneLine } from '@seti/shared'
import type { SweepSum } from '../store/clone-sweep.js'

const emptyLine = (sum: SweepSum): DreamCloneLine => ({
  task_id: sum.task_id,
  title: sum.title,
  removed: 0,
  removed_bytes: 0,
  slimmed: 0,
  slimmed_bytes: 0,
  tmp: 0,
  tmp_bytes: 0,
  caches: 0,
  cache_bytes: 0,
  kept: {},
})

function add(line: DreamCloneLine, sum: SweepSum): DreamCloneLine {
  switch (sum.action) {
    case 'removed':
      return { ...line, removed: line.removed + sum.count, removed_bytes: line.removed_bytes + sum.bytes }
    case 'slimmed':
      return { ...line, slimmed: line.slimmed + sum.count, slimmed_bytes: line.slimmed_bytes + sum.bytes }
    case 'emptied':
      return { ...line, tmp: line.tmp + sum.count, tmp_bytes: line.tmp_bytes + sum.bytes }
    case 'pruned':
      return { ...line, caches: line.caches + sum.count, cache_bytes: line.cache_bytes + sum.bytes }
    case 'kept':
      return { ...line, kept: { ...line.kept, [sum.why]: (line.kept[sum.why] ?? 0) + sum.count } }
  }
}

/** Each night's lines of the clone sweep, one per agent and one for folders no agent owns. */
export function cloneLines(sums: readonly SweepSum[]): Map<string, DreamCloneLine[]> {
  const nights = new Map<string, Map<string, DreamCloneLine>>()
  for (const sum of sums) {
    const lines = nights.get(sum.night) ?? new Map<string, DreamCloneLine>()
    nights.set(sum.night, lines)
    const key = sum.task_id ?? ''
    lines.set(key, add(lines.get(key) ?? emptyLine(sum), sum))
  }
  return new Map([...nights].map(([night, lines]) => [night, [...lines.values()]]))
}

/** The bytes the sweep freed in these lines: clones, and rebuildable /tmp entries and caches. */
export const sweptFreed = (lines: readonly DreamCloneLine[]) => ({
  clone: lines.reduce((sum, line) => sum + line.removed_bytes + line.slimmed_bytes, 0),
  rebuildable: lines.reduce((sum, line) => sum + line.tmp_bytes + line.cache_bytes, 0),
})
