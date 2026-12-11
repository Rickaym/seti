/** Rows mounted beyond each edge of the viewport, so a quick scroll shows no gap. */
const OVERSCAN = 8

/** A scroller's scroll position and visible height, in pixels. */
export interface View {
  top: number
  height: number
}

export interface RowRange {
  first: number
  last: number
  padStart: number
  padEnd: number
}

/**
 * The rows of a list of same-height rows to mount for a view, and the space for the rest.
 * Without a view every row mounts; before the scroller is measured, only the first few do.
 */
export function rowWindow(count: number, view: View | null, rowPx: number): RowRange {
  if (count === 0) {
    return { first: 0, last: -1, padStart: 0, padEnd: 0 }
  }
  if (view === null || rowPx <= 0) {
    return { first: 0, last: count - 1, padStart: 0, padEnd: 0 }
  }
  const first = Math.max(0, Math.floor(view.top / rowPx) - OVERSCAN)
  const last = Math.min(count - 1, Math.ceil((view.top + view.height) / rowPx) + OVERSCAN)
  return { first, last, padStart: first * rowPx, padEnd: (count - 1 - last) * rowPx }
}
