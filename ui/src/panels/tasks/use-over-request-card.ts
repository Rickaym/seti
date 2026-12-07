import { useEffect, useState, type RefObject } from 'react'

const overlaps = (a: DOMRect, b: DOMRect) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom

/** Whether `over`, while `shown`, sits on top of a request card in `scroller`, as either moves. */
export function useOverRequestCard(
  over: RefObject<HTMLElement | null>,
  scroller: RefObject<HTMLElement | null>,
  shown: boolean,
): boolean {
  const [covers, setCovers] = useState(false)
  useEffect(() => {
    const area = scroller.current
    if (area === null || !shown) {
      return undefined
    }
    let frame = 0
    const check = () => {
      frame = 0
      const box = over.current?.getBoundingClientRect()
      const cards = Array.from(area.querySelectorAll('[data-request-card]'))
      setCovers(box !== undefined && cards.some((card) => overlaps(box, card.getBoundingClientRect())))
    }
    const schedule = () => {
      if (frame === 0) {
        frame = requestAnimationFrame(check)
      }
    }
    schedule()
    area.addEventListener('scroll', schedule, { passive: true })
    const resized = new ResizeObserver(schedule)
    resized.observe(area)
    const changed = new MutationObserver(schedule)
    changed.observe(area, { childList: true, subtree: true })
    return () => {
      cancelAnimationFrame(frame)
      area.removeEventListener('scroll', schedule)
      resized.disconnect()
      changed.disconnect()
    }
  }, [over, scroller, shown])
  return covers
}
