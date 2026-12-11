import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { rowWindow, type RowRange, type View } from '@/lib/row-window'

/** Lists up to this many rows mount them all, so the browser's find and Tab reach every one. */
const VIRTUAL_FROM = 100

interface Options {
  count: number
  /** A row's height in pixels until the first mounted row is measured; rows share one height. */
  estimate: number
  scroller: RefObject<HTMLElement | null>
}

export interface VirtualRows extends RowRange {
  virtual: boolean
}

const STEPS: Record<string, (from: number, last: number) => number> = {
  ArrowDown: (from, last) => Math.min(from + 1, last),
  ArrowUp: (from) => Math.max(from - 1, 0),
  Home: () => 0,
  End: (_from, last) => last,
}

const indexOf = (target: EventTarget | null) =>
  target instanceof Element ? Number(target.closest('[data-index]')?.getAttribute('data-index') ?? NaN) : NaN

const focusable = (row: Element | null) =>
  row?.querySelector<HTMLElement>('button, a[href], [tabindex]:not([tabindex="-1"])') ?? null

const rowAt = (scroller: HTMLElement, index: number) => scroller.querySelector(`[data-index="${String(index)}"]`)

/** The scroller's position, its height (at most the window's) and its first row's layout height. */
function viewOf(element: HTMLElement, rowPx: number): View & { rowPx: number } {
  const row = element.querySelector('[data-index]')
  const measured = row instanceof HTMLElement ? row.offsetHeight : 0
  return {
    top: element.scrollTop,
    height: Math.min(element.clientHeight, window.innerHeight),
    rowPx: measured > 0 ? measured : rowPx,
  }
}

/** Follows the scroller's position, size and row height while the list is long. */
function useView(scroller: RefObject<HTMLElement | null>, virtual: boolean, estimate: number) {
  const [view, setView] = useState({ top: 0, height: 0, rowPx: estimate })
  useLayoutEffect(() => {
    const element = scroller.current
    if (!virtual || element === null) {
      return undefined
    }
    const read = () => {
      setView((prev) => {
        const next = viewOf(element, prev.rowPx)
        const same = prev.top === next.top && prev.height === next.height && prev.rowPx === next.rowPx
        return same ? prev : next
      })
    }
    read()
    element.addEventListener('scroll', read, { passive: true })
    const resize = new ResizeObserver(read)
    resize.observe(element)
    return () => {
      element.removeEventListener('scroll', read)
      resize.disconnect()
    }
  }, [scroller, virtual])
  return view
}

/** Up, Down, Home and End move focus between rows, scrolling a row not mounted into view first. */
function useRowKeys(scroller: RefObject<HTMLElement | null>, count: number, rowPx: number) {
  const pending = useRef<number | null>(null)
  useLayoutEffect(() => {
    const element = scroller.current
    const target = pending.current === null || element === null ? null : focusable(rowAt(element, pending.current))
    if (target !== null) {
      pending.current = null
      target.focus()
    }
  })
  useEffect(() => {
    const element = scroller.current
    if (element === null) {
      return undefined
    }
    const onKey = (event: KeyboardEvent) => {
      const step = STEPS[event.key]
      const from = indexOf(event.target)
      if (step === undefined || event.altKey || event.ctrlKey || event.metaKey || Number.isNaN(from)) {
        return
      }
      event.preventDefault()
      const to = step(from, count - 1)
      const target = focusable(rowAt(element, to))
      if (target !== null) {
        target.scrollIntoView({ block: 'nearest' })
        target.focus()
        return
      }
      pending.current = to
      const top = to * rowPx
      element.scrollTop = top < element.scrollTop ? top : top + rowPx - element.clientHeight
    }
    element.addEventListener('keydown', onKey)
    return () => {
      element.removeEventListener('keydown', onKey)
    }
  }, [scroller, count, rowPx])
}

/** Which rows of a long list to mount: those near the scroller's viewport, or all of a short one. */
export function useVirtualRows({ count, estimate, scroller }: Options): VirtualRows {
  const virtual = count > VIRTUAL_FROM
  const view = useView(scroller, virtual, estimate)
  useRowKeys(scroller, count, view.rowPx)
  return { ...rowWindow(count, virtual ? view : null, view.rowPx), virtual }
}
