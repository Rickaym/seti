import type { DiffLine } from '@seti/shared'

export type DiffRow = DiffLine | { kind: 'skip'; count: number }

/** Keeps `context` unchanged lines around each change and folds longer unchanged runs. */
export function foldUnchanged(lines: readonly DiffLine[], context = 2): DiffRow[] {
  const near = lines.map((_, index) =>
    lines.slice(Math.max(0, index - context), index + context + 1).some((l) => l.kind !== 'same'),
  )
  const rows: DiffRow[] = []
  lines.forEach((l, index) => {
    if (near[index] === true) {
      rows.push(l)
      return
    }
    const last = rows.at(-1)
    if (last?.kind === 'skip') {
      last.count++
    } else {
      rows.push({ kind: 'skip', count: 1 })
    }
  })
  return rows
}
