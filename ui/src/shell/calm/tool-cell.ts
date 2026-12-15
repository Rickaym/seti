import type { GridShape } from './Tool'

/** A tool's cell in each shape of the grid. */
export const TOOL_CELL: Record<GridShape, string> = {
  row: 'size-8 min-w-0 shrink justify-center rounded-lg pointer-coarse:size-11',
  column: 'size-8 justify-center rounded-lg pointer-coarse:size-11',
  tiles: 'min-h-16 flex-col justify-center gap-1 rounded-xl px-1 text-meta',
}
