import type { DreamCloneLine } from '@seti/shared'
import type { SweepSum } from '../store/clone-sweep.js'

const emptyLine = (sum: SweepSum): DreamCloneLine => ({
  task_id: sum.task_id,
  title: sum.title,
  removed: 0,
  removed_bytes: 0,
  slimmed: 0,
  slimmed_bytes: 0,
  kept: {},
})

function add(line: DreamCloneLine, sum: SweepSum): DreamCloneLine {
  if (sum.action === 'removed') {
    return { ...line, removed: line.removed + sum.count, removed_bytes: line.removed_bytes + sum.bytes }
  }
  if (sum.action === 'slimmed') {
    return { ...line, slimmed: line.slimmed + sum.count, slimmed_bytes: line.slimmed_bytes + sum.bytes }
  }
  return { ...line, kept: { ...line.kept, [sum.why]: (line.kept[sum.why] ?? 0) + sum.count } }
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

/** The bytes the sweep freed in these lines. */
export const cloneFreed = (lines: readonly DreamCloneLine[]): number =>
  lines.reduce((sum, line) => sum + line.removed_bytes + line.slimmed_bytes, 0)
