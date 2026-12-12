import { Grip, X } from 'lucide-react'
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import { Hint } from '@/components/Hint'
import { cn } from '@/lib/utils'
import { clampFrame, moved, resized, type Edge, type Frame } from './window-frame'
import type { WindowPlace } from './window-place'

/** How far one arrow key moves or resizes the window. */
const STEP = 16

const HANDLES: readonly { edge: Edge; className: string }[] = [
  { edge: 'n', className: '-top-1 inset-x-3 h-2 cursor-ns-resize' },
  { edge: 's', className: '-bottom-1 inset-x-3 h-2 cursor-ns-resize' },
  { edge: 'e', className: '-right-1 inset-y-3 w-2 cursor-ew-resize' },
  { edge: 'w', className: '-left-1 inset-y-3 w-2 cursor-ew-resize' },
  { edge: 'nw', className: '-top-1 -left-1 size-3 cursor-nwse-resize calm:top-0 calm:left-0' },
  { edge: 'ne', className: '-top-1 -right-1 size-3 cursor-nesw-resize calm:top-0 calm:right-0' },
  { edge: 'sw', className: '-bottom-1 -left-1 size-3 cursor-nesw-resize calm:bottom-0 calm:left-0' },
  { edge: 'se', className: '-right-1 -bottom-1 size-3 cursor-nwse-resize calm:right-0 calm:bottom-0' },
]

const ARROWS: Readonly<Record<string, [number, number]>> = {
  ArrowLeft: [-STEP, 0],
  ArrowRight: [STEP, 0],
  ArrowUp: [0, -STEP],
  ArrowDown: [0, STEP],
}

const viewport = () => ({ width: window.innerWidth, height: window.innerHeight })

interface Drag {
  pointer: number
  fromX: number
  fromY: number
  start: Frame
  edge: Edge | null
}

/** The window's frame on screen: dragged and resized live, kept by the device when a change ends. */
function useFrame(place: WindowPlace) {
  const [frame, setFrame] = useState(() => place.frame())
  const drag = useRef<Drag | null>(null)
  useEffect(() => {
    const fit = () => {
      setFrame((current) => clampFrame(current, viewport()))
    }
    window.addEventListener('resize', fit)
    return () => {
      window.removeEventListener('resize', fit)
    }
  }, [])
  const begin = (edge: Edge | null) => (event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0) {
      return
    }
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { pointer: event.pointerId, fromX: event.clientX, fromY: event.clientY, start: frame, edge }
  }
  const follow = (event: ReactPointerEvent<HTMLElement>) => {
    const current = drag.current
    if (current?.pointer !== event.pointerId) {
      return
    }
    const [dx, dy] = [event.clientX - current.fromX, event.clientY - current.fromY]
    const next = current.edge === null ? moved(current.start, dx, dy) : resized(current.start, current.edge, dx, dy)
    setFrame(clampFrame(next, viewport()))
  }
  const end = (event: ReactPointerEvent<HTMLElement>) => {
    if (drag.current?.pointer === event.pointerId) {
      drag.current = null
      place.setFrame(frame)
    }
  }
  const step = (event: KeyboardEvent<HTMLElement>) => {
    const arrow = ARROWS[event.key]
    if (arrow === undefined || event.altKey || event.ctrlKey || event.metaKey) {
      return
    }
    event.preventDefault()
    const [dx, dy] = arrow
    const next = clampFrame(event.shiftKey ? resized(frame, 'se', dx, dy) : moved(frame, dx, dy), viewport())
    setFrame(next)
    place.setFrame(next)
  }
  const pointer = { onPointerMove: follow, onPointerUp: end, onPointerCancel: end }
  return { frame, begin, pointer, step }
}

interface FloatingWindowProps {
  title: string
  /** Esc inside closes it; off for a window whose content takes Esc, such as a canvas. */
  escapeCloses?: boolean
  place: WindowPlace
  onClose: () => void
  /** Drawn in the header in place of the title, such as tabs; the grip still drags the window. */
  header?: ReactNode
  children: ReactNode
}

/**
 * A window over the page, as the pad and drawings open from the rail: its header drags it, its
 * edges and corners resize it, arrow keys on the header move it and Shift with them resizes it,
 * and Esc inside it closes it.
 */
export function FloatingWindow({ title, escapeCloses = true, place, onClose, header, children }: FloatingWindowProps) {
  const { frame, begin, pointer, step } = useFrame(place)
  const [element, setElement] = useState<HTMLElement | null>(null)
  useEffect(() => {
    if (element === null || !escapeCloses) {
      return undefined
    }
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
      }
    }
    element.addEventListener('keydown', onKeyDown)
    return () => {
      element.removeEventListener('keydown', onKeyDown)
    }
  }, [element, escapeCloses, onClose])
  return (
    <section
      ref={setElement}
      aria-label={title}
      data-floating-window=""
      style={{ left: frame.x, top: frame.y, width: frame.width, height: frame.height }}
      className="fixed z-50 flex flex-col border border-border bg-popover text-popover-foreground shadow-lg calm:overflow-hidden calm:rounded-[14px] calm:border-input calm:bg-card calm:text-card-foreground calm:shadow-xl"
    >
      <div className="flex h-8 shrink-0 items-center border-b border-border calm:h-10 calm:gap-0.5 calm:px-1">
        <Hint text="Drag to move. Arrow keys move it, Shift with them resizes it">
          <button
            type="button"
            aria-label={`Move ${title.toLowerCase()}`}
            className={cn(
              'focus-ring-inset flex h-full cursor-move touch-none items-center gap-2 px-2 text-xs text-muted-foreground select-none calm:rounded-lg',
              header === undefined ? 'min-w-0 flex-1' : 'shrink-0',
            )}
            onPointerDown={begin(null)}
            onKeyDown={step}
            {...pointer}
          >
            <Grip className="size-3.5 shrink-0" />
            {header === undefined && title}
          </button>
        </Hint>
        {header !== undefined && <div className="flex h-full min-w-0 flex-1 items-stretch">{header}</div>}
        <button
          type="button"
          aria-label={`Close ${title.toLowerCase()}`}
          className="focus-ring-inset flex size-8 shrink-0 items-center justify-center text-muted-foreground hover:bg-accent hover:text-accent-foreground calm:rounded-lg"
          onClick={onClose}
        >
          <X className="size-4" />
        </button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col">{children}</div>
      {HANDLES.map(({ edge, className }) => (
        <div
          key={edge}
          aria-hidden
          data-resize={edge}
          className={`absolute touch-none ${className}`}
          onPointerDown={begin(edge)}
          {...pointer}
        />
      ))}
    </section>
  )
}
