import { useLayoutEffect, useRef, useState } from 'react'
import { retypePlan, retypeSlots, textAt } from '@/lib/retype'

/** A change to retype: its count, which restarts the motion, and the text it replaced. */
export interface RetypeChange {
  run: number
  was: string | null
}

/**
 * The text a changing line shows while it is erased and typed again, or null when it shows its
 * own text. A newer change starts from the characters on screen, so changes never queue.
 */
export function useRetype(text: string, change: RetypeChange | null, settle: () => void): string | null {
  const [shown, setShown] = useState<string | null>(null)
  const current = useRef<string | null>(null)
  useLayoutEffect(() => {
    const show = (next: string | null) => {
      current.current = next
      setShown(next)
    }
    const from = current.current ?? change?.was ?? ''
    const plan = change === null ? [] : retypePlan(from, text)
    if (plan.length === 0 || !retypeSlots.take()) {
      show(null)
      if (change !== null) {
        settle()
      }
      return undefined
    }
    show(from)
    const began = performance.now()
    const end = plan.at(-1)?.at ?? 0
    let frame = 0
    let held = true
    const release = () => {
      if (held) {
        held = false
        retypeSlots.give()
      }
    }
    const tick = (now: number) => {
      const elapsed = now - began
      if (elapsed >= end) {
        release()
        show(null)
        settle()
        return
      }
      const step = textAt(plan, elapsed)
      if (step !== null && step !== current.current) {
        show(step)
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(frame)
      release()
    }
  }, [change, text, settle])
  return shown
}
