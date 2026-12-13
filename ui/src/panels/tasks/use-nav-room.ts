import { useLayoutEffect, type RefObject } from 'react'

/** The space kept between the transcript's last line and the floating control above it. */
const NAV_GAP_PX = 8

/**
 * Publishes the height of `nav`, while `shown`, as `--own-nav-room` on `scroller`, which a spacer
 * at the transcript's end takes, so its last bubble and line scroll clear of the control.
 */
export function useNavRoom(
  nav: RefObject<HTMLElement | null>,
  scroller: RefObject<HTMLElement | null>,
  shown: boolean,
): void {
  useLayoutEffect(() => {
    const area = scroller.current
    const box = nav.current
    if (area === null || box === null || !shown) {
      return undefined
    }
    const publish = () => {
      const atEnd = area.scrollHeight - area.clientHeight - area.scrollTop <= 2
      area.style.setProperty('--own-nav-room', `${String(Math.ceil(box.offsetHeight) + NAV_GAP_PX)}px`)
      if (atEnd) {
        area.scrollTo({ top: area.scrollHeight })
      }
    }
    publish()
    const resized = new ResizeObserver(publish)
    resized.observe(box)
    return () => {
      resized.disconnect()
      area.style.removeProperty('--own-nav-room')
    }
  }, [nav, scroller, shown])
}
