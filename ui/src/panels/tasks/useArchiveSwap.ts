import { useCallback, useLayoutEffect, useRef, useState } from 'react'

/** The row's last drawn mark, which Archive stands in for while it shows; null when none is drawn. */
export interface ArchiveSwap {
  mark: string | null
  width: number
}

const NONE: ArchiveSwap = { mark: null, width: 0 }

/** The last mark at the row's end with a width; a mark a mod hides from sight has none. */
function lastMark(row: HTMLElement): ArchiveSwap {
  const marks = [...row.querySelectorAll<HTMLElement>(':scope > [data-row-mark], :scope > [data-status-light]')]
  const last = marks.filter((mark) => mark.getBoundingClientRect().width > 1).at(-1)
  if (last === undefined) {
    return NONE
  }
  return { mark: last.dataset.rowMark ?? 'light', width: last.getBoundingClientRect().width }
}

/** Finds the mark Archive takes the place of, after each render and whenever the row is reached. */
export function useArchiveSwap() {
  const rowRef = useRef<HTMLButtonElement>(null)
  const [swap, setSwap] = useState<ArchiveSwap>(NONE)
  const measure = useCallback(() => {
    const row = rowRef.current
    if (row === null) {
      return
    }
    const next = lastMark(row)
    setSwap((current) => (current.mark === next.mark && current.width === next.width ? current : next))
  }, [])
  useLayoutEffect(measure)
  return { rowRef, swap, measure }
}
