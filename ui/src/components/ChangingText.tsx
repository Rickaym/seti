import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Hint } from '@/components/Hint'
import { lineMemory } from '@/lib/line-memory'
import { prefersReducedMotion } from '@/lib/motion'
import { cn } from '@/lib/utils'

/** One change being shown: its count, which restarts the animation, and the text it replaced. */
interface Change {
  run: number
  was: string | null
}

/** Where the line was last drawn, and its parent, which stays while the line itself is gone. */
interface Place {
  element: HTMLElement
  parent: HTMLElement | null
}

/** Whether the line is on screen at all; a hidden page or a narrow header shows no change. */
function drawn(place: Place | null): boolean {
  const target = place?.element.isConnected === true ? place.element : place?.parent
  return target !== null && target !== undefined && target.getClientRects().length > 0
}

/** The change a line is showing; a real change of its text starts one, its animation ends it. */
function useLineChange(track: string, text: string | null) {
  const [change, setChange] = useState<Change | null>(null)
  const last = useRef<{ text: string | null } | null>(null)
  const place = useRef<Place | null>(null)
  useLayoutEffect(() => {
    const before = last.current
    last.current = { text }
    const step =
      before === null
        ? lineMemory.mounted(track, text, performance.now())
        : lineMemory.changed(track, before.text, text)
    const was = step.kind === 'changed' && !prefersReducedMotion() && drawn(place.current) ? step.was : undefined
    setChange((shown) => (was === undefined ? null : { run: (shown?.run ?? 0) + 1, was }))
  }, [track, text])
  useLayoutEffect(
    () => () => {
      lineMemory.left(track, performance.now())
      last.current = null
    },
    [track],
  )
  const settle = useCallback(() => {
    setChange(null)
  }, [])
  const ref = useCallback((element: HTMLElement | null) => {
    if (element !== null) {
      place.current = { element, parent: element.parentElement }
    }
  }, [])
  return { change, settle, ref }
}

interface ChangingTextProps {
  /** The line, such as an agent's status line; null shows nothing once the last one faded. */
  text: string | null
  /** Whose line it is and where, such as `row:<task id>`, so a remount is not a change. */
  track: string
  /** Classes of the element holding the line, such as its text style and spacing. */
  className?: string
  /** Wraps the line over two lines at most, instead of cutting it to one. */
  twoLines?: boolean
  /** Shown before the line while it shows, such as a separating dot. */
  lead?: ReactNode
  testId?: string
  /** Shows the whole line on hover, for a line cut to fit. */
  hint?: boolean
}

const STACK = 'grid min-w-0 grid-cols-[minmax(0,1fr)] *:[grid-area:1/1] *:max-w-full *:justify-self-start'

/** How the line enters: written in where there was none, or after the old one fades. */
const entry = (change: Change | null) => {
  if (change === null) {
    return undefined
  }
  return change.was === null ? 'in' : 'swap'
}

/**
 * A quiet line whose new text is written in when it changes, while the old one fades out; the
 * text node holds the new text at once, and nothing moves on first sight or with reduced motion.
 */
export function ChangingText({
  text,
  track,
  className,
  twoLines = false,
  lead,
  testId,
  hint = false,
}: ChangingTextProps) {
  const { change, settle, ref } = useLineChange(track, text)
  const was = change?.was ?? null
  if (text === null && was === null) {
    return null
  }
  const fit = twoLines ? 'line-clamp-2' : 'truncate'
  const line = text !== null && (
    <span
      key={change?.run ?? 0}
      data-testid={testId}
      data-changing={entry(change)}
      className={fit}
      onAnimationEnd={settle}
    >
      {text}
    </span>
  )
  return (
    <span ref={ref} className={className}>
      {lead}
      <span className={STACK}>
        {line !== false && hint ? <Hint text={text}>{line}</Hint> : line}
        {was !== null && (
          <span
            aria-hidden
            data-line-was=""
            className={cn(fit, 'pointer-events-none select-none')}
            onAnimationEnd={text === null ? settle : undefined}
          >
            {was}
          </span>
        )}
      </span>
    </span>
  )
}
