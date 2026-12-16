import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Hint } from '@/components/Hint'
import { MarkdownLine } from '@/components/markdown-text/MarkdownText'
import { plainLine } from '@/components/markdown-text/parsed'
import { useRetype, type RetypeChange } from '@/hooks/useRetype'
import { lineMemory } from '@/lib/line-memory'
import { prefersReducedMotion } from '@/lib/motion'
import { cn } from '@/lib/utils'

/** Where the line was last drawn, and its parent, which stays while the line itself is gone. */
interface Place {
  element: HTMLElement
  parent: HTMLElement | null
}

interface Area {
  top: number
  bottom: number
  left: number
  right: number
}

const clip = (area: Area, box: Area): Area => ({
  top: Math.max(area.top, box.top),
  bottom: Math.min(area.bottom, box.bottom),
  left: Math.max(area.left, box.left),
  right: Math.min(area.right, box.right),
})

/** Whether any of the element shows in the window and in every box that scrolls or clips it. */
function onScreen(element: HTMLElement): boolean {
  let area = clip(element.getBoundingClientRect(), {
    top: 0,
    bottom: window.innerHeight,
    left: 0,
    right: window.innerWidth,
  })
  for (let node = element.parentElement; node !== null && node !== document.body; node = node.parentElement) {
    if (getComputedStyle(node).overflow !== 'visible') {
      area = clip(area, node.getBoundingClientRect())
    }
  }
  return area.top < area.bottom && area.left < area.right
}

/** Whether the line is on screen: not on a hidden page, in a narrow header or scrolled away. */
function drawn(place: Place | null): boolean {
  const target = place?.element.isConnected === true ? place.element : place?.parent
  return target !== null && target !== undefined && target.getClientRects().length > 0 && onScreen(target)
}

/** The change a line is showing; a real change of its text starts one, its animation ends it. */
function useLineChange(track: string, text: string | null) {
  const [change, setChange] = useState<RetypeChange | null>(null)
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

/**
 * A quiet line of agent text, its Markdown drawn on one line, that when it changes is erased back
 * to where the texts differ and typed again, as plain words, behind a thin caret; nothing moves
 * on first sight, off screen or with reduced motion.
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
  const plainChange = useMemo(
    () => (change === null ? null : { run: change.run, was: change.was === null ? null : plainLine(change.was) }),
    [change],
  )
  const shown = useRetype(text === null ? '' : plainLine(text), plainChange, settle)
  if (text === null && shown === null) {
    return null
  }
  const fit = twoLines ? 'line-clamp-2' : 'truncate'
  const line = text !== null && (
    <span
      data-testid={testId}
      data-changing={shown === null ? undefined : 'retype'}
      aria-live="polite"
      className={cn(fit, shown !== null && 'opacity-0')}
    >
      <MarkdownLine text={text} />
    </span>
  )
  return (
    <span ref={ref} className={className}>
      {lead}
      <span className={STACK}>
        {line !== false && hint ? <Hint text={plainLine(text)}>{line}</Hint> : line}
        {shown !== null && (
          <span aria-hidden data-line-typing="" className={cn(fit, 'pointer-events-none select-none')}>
            {shown}
            <span
              data-line-caret=""
              className="ml-px inline-block h-[1em] w-px bg-[var(--agent-stripe,currentColor)] align-[-0.1em]"
            />
          </span>
        )}
      </span>
    </span>
  )
}
