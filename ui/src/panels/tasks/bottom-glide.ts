import { useCallback, useEffect, useRef, type RefObject } from 'react'
import { prefersReducedMotion } from '@/lib/motion'

/** How long the chat takes to glide down to its newest line. */
export const GLIDE_MS = 200

/** Past this many screens a glide would sweep a long stretch, so the chat moves at once. */
const FAR_SCREENS = 1.5

/** The parts of the scroller a glide reads and moves, so tests can stand in for the DOM. */
export interface GlideScroller {
  scrollTop: number
  readonly scrollHeight: number
  readonly clientHeight: number
}

/** Frames as the browser gives them, so tests can step through them. */
export interface Frames {
  now: () => number
  request: (step: (now: number) => void) => number
  cancel: (frame: number) => void
}

const browserFrames: Frames = {
  now: () => performance.now(),
  request: (step) => requestAnimationFrame(step),
  cancel: (frame) => {
    cancelAnimationFrame(frame)
  },
}

const easeOut = (t: number) => 1 - (1 - t) ** 3

/**
 * Keeps a chat at its newest line by a short glide of bounded length instead of a jump; past a
 * screen and a half, or with reduced motion, it moves at once. `sticks` stops a glide the moment
 * the reader scrolls away.
 */
export function bottomGlide(scroller: () => GlideScroller | null, sticks: () => boolean, frames = browserFrames) {
  let frame = 0
  let from = 0
  let start = 0
  const bottom = (el: GlideScroller) => el.scrollHeight - el.clientHeight
  const stop = () => {
    frames.cancel(frame)
    frame = 0
  }
  const step = (now: number) => {
    frame = 0
    const el = scroller()
    if (el === null || !sticks()) {
      return
    }
    // A frame's time can be from before the glide began, and a step up would read as reading up.
    const t = Math.min(1, Math.max(0, now - start) / GLIDE_MS)
    el.scrollTop = t >= 1 ? bottom(el) : from + (bottom(el) - from) * easeOut(t)
    if (t < 1) {
      frame = frames.request(step)
    }
  }
  return {
    /** Moves to the newest line; `instant` for a view that just appeared or changed size. */
    toBottom(instant = false) {
      const el = scroller()
      if (el === null) {
        return
      }
      const gap = bottom(el) - el.scrollTop
      if (gap <= 0.5 && frame === 0) {
        return
      }
      if (instant || gap > el.clientHeight * FAR_SCREENS || prefersReducedMotion()) {
        stop()
        el.scrollTop = el.scrollHeight
        return
      }
      from = el.scrollTop
      start = frames.now()
      if (frame === 0) {
        frame = frames.request(step)
      }
    },
    stop,
    /** Whether a glide is under way, which growth meanwhile should follow rather than cut short. */
    gliding: () => frame !== 0,
  }
}

/** How long after a chat first shows its rows that growth still lands at once, as it settles. */
const SETTLE_MS = 600

/**
 * Pins a chat's scroller to its newest line: at once while it first settles, then by glides.
 * Returns `pin`; `keep`, for growth that only follows a glide under way and else lands at once,
 * as when the reader opens a fold; and `shown`, which the chat calls once its rows first show.
 */
export function useBottomPin(scroller: RefObject<HTMLElement | null>, stick: RefObject<boolean>) {
  const glide = useRef<ReturnType<typeof bottomGlide> | null>(null)
  const readyAt = useRef(0)
  const pin = useCallback(
    (instant = false) => {
      glide.current ??= bottomGlide(
        () => scroller.current,
        () => stick.current,
      )
      const settled = readyAt.current > 0 && performance.now() >= readyAt.current
      glide.current.toBottom(instant || !settled)
    },
    [scroller, stick],
  )
  const shown = useCallback(() => {
    if (readyAt.current === 0) {
      readyAt.current = performance.now() + SETTLE_MS
    }
  }, [])
  useEffect(() => {
    const el = scroller.current
    const stop = () => glide.current?.stop()
    el?.addEventListener('wheel', stop, { passive: true })
    el?.addEventListener('touchstart', stop, { passive: true })
    return () => {
      stop()
      el?.removeEventListener('wheel', stop)
      el?.removeEventListener('touchstart', stop)
    }
  }, [scroller])
  const keep = useCallback(() => {
    pin(glide.current?.gliding() !== true)
  }, [pin])
  return { pin, keep, shown }
}
