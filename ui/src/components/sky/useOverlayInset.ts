import { useLayoutEffect, useState, type RefObject } from 'react'
import type { PlotInset } from './model'

/** Room left between the day's path and a group laid over the band. */
const MARGIN = 12

const SAME = (a: PlotInset, b: PlotInset) => a.left === b.left && a.right === b.right

/**
 * How far the groups laid over each end of the band reach into it, so the day's path keeps to the
 * room between them. It measures again when any of them resizes, the window resizes, or the
 * installed app's title bar moves the groups.
 */
export function useOverlayInset(
  band: RefObject<HTMLElement | null>,
  start: RefObject<HTMLElement | null>,
  end: RefObject<HTMLElement | null>,
): PlotInset {
  const [inset, setInset] = useState<PlotInset>({ left: 0, right: 0 })
  useLayoutEffect(() => {
    const area = band.current
    const left = start.current
    const right = end.current
    if (area === null || left === null || right === null) {
      return undefined
    }
    const measure = () => {
      const box = area.getBoundingClientRect()
      const next = {
        left: Math.max(0, Math.round(left.getBoundingClientRect().right - box.left + MARGIN)),
        right: Math.max(0, Math.round(box.right - right.getBoundingClientRect().left + MARGIN)),
      }
      setInset((was) => (SAME(was, next) ? was : next))
    }
    measure()
    const sizes = new ResizeObserver(measure)
    for (const node of [area, left, right]) {
      sizes.observe(node)
    }
    const titlebar = new MutationObserver(measure)
    titlebar.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'data-titlebar'] })
    window.addEventListener('resize', measure)
    return () => {
      sizes.disconnect()
      titlebar.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [band, start, end])
  return inset
}
