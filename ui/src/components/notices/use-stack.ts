import { useEffect, useRef, useState, type PointerEvent, type RefObject } from 'react'
import { holdToasts } from '@/lib/toast'
import { type Edges, STACK_GAP, STACK_OBSTACLES, STACK_RIGHT, stackPlace } from './stack-place'

/** How often the stack looks again for composers that moved, opened or closed. */
const LOOK_MS = 400

/** Where the stack stands: its distance from the viewport's bottom and right edges, and its room. */
interface Spot {
  bottom: number
  right: number
  /** The most height it may take before it scrolls; unknown until it is first placed. */
  maxHeight: number | undefined
}

function shown(el: Element): Edges[] {
  const box = el.getBoundingClientRect()
  return box.width > 0 && box.height > 0 ? [box] : []
}

/** Beside a mouse: low in the main area's bottom right corner, clear of composers and calls. */
function cornerSpot(stack: HTMLElement, main: HTMLElement | null, obstacles: Element[]): Spot {
  const area = main?.getBoundingClientRect() ?? { top: 0, right: window.innerWidth, bottom: window.innerHeight }
  const { edge, room } = stackPlace({
    corner: { x: area.right, y: area.bottom },
    top: Math.max(area.top, 0) + STACK_GAP,
    width: stack.offsetWidth,
    height: Math.max(stack.offsetHeight, stack.scrollHeight),
    obstacles: obstacles.flatMap(shown),
  })
  return {
    bottom: Math.round(window.innerHeight - edge),
    right: Math.round(window.innerWidth - area.right + STACK_RIGHT),
    maxHeight: Math.floor(room),
  }
}

/** Whether a point lies in the stack's box before or after it moves down by `down`. */
function under(point: { x: number; y: number } | null, box: Edges, down: number): boolean {
  const across = point !== null && point.x >= box.left && point.x <= box.right
  const top = Math.min(box.top, box.top + down)
  const bottom = Math.max(box.bottom, box.bottom + down)
  return across && point.y >= top && point.y <= bottom
}

/** Calls `change` when the stack or an obstacle it was last given changes size. */
function sizeWatch(stack: HTMLElement | null, change: () => void) {
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(change)
  let watched: Element[] = []
  if (stack !== null) {
    observer?.observe(stack)
  }
  const watch = (obstacles: Element[]) => {
    const same = obstacles.length === watched.length && obstacles.every((el, at) => el === watched[at])
    if (observer === null || same) {
      return
    }
    observer.disconnect()
    for (const el of stack === null ? obstacles : [stack, ...obstacles]) {
      observer.observe(el)
    }
    watched = obstacles
  }
  return { watch, stop: () => observer?.disconnect() }
}

/** Whether the mutations added or removed something the stack stays clear of. */
function touchesObstacle(records: readonly MutationRecord[], avoid: string): boolean {
  return records.some((record) =>
    [...record.addedNodes, ...record.removedNodes].some(
      (node) => node instanceof Element && (node.matches(avoid) || node.querySelector(avoid) !== null),
    ),
  )
}

/**
 * The stack's spot, rechecked while it shows, as it or an obstacle resizes or one comes or goes,
 * and a count that changes when a move carries the stack under or away from the mouse.
 */
function useSpot(stack: RefObject<HTMLElement | null>, anchor: RefObject<HTMLElement | null> | null, avoid: string) {
  const [spot, setSpot] = useState<Spot>({ bottom: STACK_GAP, right: STACK_RIGHT, maxHeight: undefined })
  const [shifts, setShifts] = useState(0)
  const last = useRef(spot)
  useEffect(() => {
    let pointer: { x: number; y: number } | null = null
    let frame = 0
    const look = () => {
      frame = 0
      const el = stack.current
      if (el === null) {
        return
      }
      const obstacles = [...document.querySelectorAll(avoid)]
      sizes.watch(obstacles)
      const next = cornerSpot(el, anchor?.current ?? null, obstacles)
      const was = last.current
      if (was.bottom === next.bottom && was.right === next.right && was.maxHeight === next.maxHeight) {
        return
      }
      if (under(pointer, el.getBoundingClientRect(), was.bottom - next.bottom)) {
        setShifts((count) => count + 1)
      }
      last.current = next
      setSpot(next)
    }
    const soon = () => {
      if (frame === 0) {
        frame = window.requestAnimationFrame(look)
      }
    }
    const track = (event: globalThis.PointerEvent) => {
      pointer = event.pointerType === 'mouse' ? { x: event.clientX, y: event.clientY } : null
    }
    const sizes = sizeWatch(stack.current, soon)
    const arrivals = new MutationObserver((records) => {
      if (touchesObstacle(records, avoid)) {
        soon()
      }
    })
    arrivals.observe(document.body, { childList: true, subtree: true })
    look()
    const timer = window.setInterval(look, LOOK_MS)
    window.addEventListener('resize', soon)
    document.addEventListener('pointermove', track, { capture: true, passive: true })
    return () => {
      window.clearInterval(timer)
      window.cancelAnimationFrame(frame)
      arrivals.disconnect()
      sizes.stop()
      window.removeEventListener('resize', soon)
      document.removeEventListener('pointermove', track, true)
    }
  }, [stack, anchor, avoid])
  return { spot, shifts }
}

/**
 * The stack's element, where it stands clear of what `avoid` matches, and a count that changes
 * each time it resizes or moves under the mouse, which re-arms the answer buttons. Esc dismisses
 * the focused one.
 */
export function useStack(
  dismiss: (key: string) => void,
  anchor: RefObject<HTMLElement | null> | null,
  avoid: string = STACK_OBSTACLES,
) {
  const ref = useRef<HTMLDivElement>(null)
  const [resized, setResized] = useState(0)
  const { spot, shifts } = useSpot(ref, anchor, avoid)
  useEffect(() => {
    const el = ref.current
    if (el === null) {
      return undefined
    }
    const report = () => {
      setResized((count) => count + 1)
    }
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(report)
    observer?.observe(el)
    const onKey = (event: KeyboardEvent) => {
      const notice = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-notice-key]') : null
      const key = notice?.dataset.noticeKey
      if (event.key === 'Escape' && !event.defaultPrevented && key !== undefined) {
        event.preventDefault()
        dismiss(key)
      }
    }
    el.addEventListener('keydown', onKey)
    return () => {
      observer?.disconnect()
      el.removeEventListener('keydown', onKey)
    }
  }, [dismiss])
  return { ref, spot, layout: resized + shifts }
}

/** Holds the notices' time while a mouse rests on the stack or the focus is in it. */
export function usePause(ref: RefObject<HTMLElement | null>) {
  const hover = useRef(false)
  useEffect(() => {
    holdToasts(() => hover.current || (ref.current?.contains(document.activeElement) ?? false))
    return () => {
      holdToasts(null)
    }
  }, [ref])
  return {
    onPointerEnter: (event: PointerEvent<HTMLElement>) => {
      hover.current = event.pointerType === 'mouse' && window.matchMedia('(hover: hover)').matches
    },
    onPointerLeave: () => {
      hover.current = false
    },
  }
}
