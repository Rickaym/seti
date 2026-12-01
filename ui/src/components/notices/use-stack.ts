import { useEffect, useRef, useState, type FocusEvent, type RefObject } from 'react'
import { pauseToasts } from '@/lib/toast'

/** The stack's bottom edge beside a mouse: clear of the status bar. */
const STATUS_CLEAR = 44
/** The gap kept above a composer. */
const GAP = 8
/** The stack's width and its distance from the right edge, as its classes set them. */
const WIDTH = 384
const RIGHT = 16
/** How often the stack looks again for composers that moved, opened or closed. */
const LOOK_MS = 400

/** How far above the bottom the stack sits so it covers no composer in its column. */
function clearBottom(): number {
  const right = window.innerWidth - RIGHT
  const left = Math.max(0, right - WIDTH)
  let bottom = STATUS_CLEAR
  for (const composer of document.querySelectorAll('[data-composer]')) {
    const box = composer.getBoundingClientRect()
    const shown = box.width > 0 && box.height > 0 && box.top < window.innerHeight
    if (shown && box.right > left && box.left < right) {
      bottom = Math.max(bottom, Math.ceil(window.innerHeight - box.top + GAP))
    }
  }
  return bottom
}

/** Above the room a phone keeps for the stack in its layout, so the stack covers nothing. */
function anchoredBottom(anchor: HTMLElement): number {
  return Math.max(0, Math.round(window.innerHeight - anchor.getBoundingClientRect().bottom))
}

/**
 * The stack's bottom, rechecked while it shows: beside a mouse clear of the status bar and any
 * composer in its column; on a phone on top of the room its layout keeps for it.
 */
function useBottom(anchor: RefObject<HTMLElement | null> | null): number {
  const [bottom, setBottom] = useState(STATUS_CLEAR)
  useEffect(() => {
    const look = () => {
      const el = anchor?.current ?? null
      setBottom(anchor === null || el === null ? clearBottom() : anchoredBottom(el))
    }
    look()
    const timer = window.setInterval(look, LOOK_MS)
    window.addEventListener('resize', look)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('resize', look)
    }
  }, [anchor])
  return bottom
}

/**
 * The stack's element, where it stands, and a count that changes each time it moves or resizes,
 * which re-arms the answer buttons; it reports its height. Esc dismisses the focused one.
 */
export function useStack(
  dismiss: (key: string) => void,
  anchor: RefObject<HTMLElement | null> | null,
  onHeight: (height: number) => void,
) {
  const ref = useRef<HTMLDivElement>(null)
  const [resized, setResized] = useState(0)
  const bottom = useBottom(anchor)
  useEffect(() => {
    const el = ref.current
    if (el === null) {
      return undefined
    }
    const report = () => {
      onHeight(el.offsetHeight)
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
  }, [dismiss, bottom, onHeight])
  return { ref, bottom, layout: resized }
}

/** Holds the notices' time while the pointer rests on the stack or the focus is in it. */
export function usePause() {
  const held = useRef({ pointer: false, focus: false })
  const hold = (part: 'pointer' | 'focus', on: boolean) => {
    held.current[part] = on
    pauseToasts(held.current.pointer || held.current.focus)
  }
  useEffect(
    () => () => {
      pauseToasts(false)
    },
    [],
  )
  return {
    onPointerEnter: () => {
      hold('pointer', true)
    },
    onPointerLeave: () => {
      hold('pointer', false)
    },
    onFocus: () => {
      hold('focus', true)
    },
    onBlur: (event: FocusEvent<HTMLElement>) => {
      if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) {
        hold('focus', false)
      }
    },
  }
}
