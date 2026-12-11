import { useCallback, useEffect, useState } from 'react'

/** Which ends of a scroller have more content past them. */
export interface ScrollEdges {
  start: boolean
  end: boolean
}

function edgesOf(el: HTMLElement, axis: 'x' | 'y'): ScrollEdges {
  const [at, view, total] =
    axis === 'x' ? [el.scrollLeft, el.clientWidth, el.scrollWidth] : [el.scrollTop, el.clientHeight, el.scrollHeight]
  return { start: at > 1, end: at + view < total - 1 }
}

/**
 * Tracks which ends of a scroller hide content, for a fade that tells touch users it scrolls.
 * Returns a callback ref, so it follows an element that mounts later, such as a tab's panel, and
 * content portaled into it later, such as a sidebar takeover's list.
 */
export function useScrollEdges(axis: 'x' | 'y') {
  const [el, setEl] = useState<HTMLElement | null>(null)
  const [edges, setEdges] = useState<ScrollEdges>({ start: false, end: false })

  useEffect(() => {
    if (el === null) {
      return undefined
    }
    const update = () => {
      const next = edgesOf(el, axis)
      setEdges((prev) => (prev.start === next.start && prev.end === next.end ? prev : next))
    }
    update()
    el.addEventListener('scroll', update, { passive: true })
    const resized = new ResizeObserver(update)
    const watchChildren = () => {
      for (const child of Array.from(el.children)) {
        resized.observe(child)
      }
      update()
    }
    const added = new MutationObserver(watchChildren)
    resized.observe(el)
    watchChildren()
    added.observe(el, { childList: true })
    return () => {
      el.removeEventListener('scroll', update)
      resized.disconnect()
      added.disconnect()
    }
  }, [el, axis])

  const ref = useCallback((node: HTMLElement | null) => {
    setEl(node)
  }, [])
  return { ref, edges }
}
