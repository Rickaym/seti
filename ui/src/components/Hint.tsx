import {
  cloneElement,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FocusEvent,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
  type Ref,
  type SyntheticEvent,
} from 'react'
import { HintBubble } from '@/components/HintBubble'
import type { HintSide } from '@/lib/hint-place'
import { quietFocus } from '@/lib/quiet-focus'
import { useTouchHold } from '@/lib/touch-hold'

const DELAY_MS = 200
const SLOW_MS = 700
/** Moving straight from one hint to the next opens the next at once, as tooltips do. */
const SKIP_MS = 300

type Handler<E> = ((event: E) => void) | undefined

interface ChildProps {
  ref?: Ref<HTMLElement>
  children?: ReactNode
  'aria-label'?: string | undefined
  'aria-describedby'?: string | undefined
  'aria-description'?: string | undefined
  'data-hint'?: string | undefined
  onPointerEnter?: Handler<PointerEvent>
  onPointerLeave?: Handler<PointerEvent>
  onPointerDown?: Handler<PointerEvent>
  onPointerMove?: Handler<PointerEvent>
  onPointerUp?: Handler<PointerEvent>
  onPointerCancel?: Handler<PointerEvent>
  onFocus?: Handler<FocusEvent>
  onBlur?: Handler<FocusEvent>
  onContextMenu?: Handler<SyntheticEvent>
  onClickCapture?: Handler<SyntheticEvent>
}

const both =
  <E,>(first: Handler<E>, second: (event: E) => void) =>
  (event: E) => {
    first?.(event)
    second(event)
  }

/** Presses a nested hint already took, so the hint around it does not open over it. */
const pressed = new WeakSet<Event>()

/** The one open hint on the page, and when the last one closed. */
const shown: { close: (() => void) | null; closedAt: number } = { close: null, closedAt: 0 }

function assignRef(ref: Ref<HTMLElement> | undefined, element: HTMLElement | null) {
  if (typeof ref === 'function') {
    ref(element)
  } else if (ref !== null && ref !== undefined) {
    Object.assign(ref, { current: element })
  }
}

/** Closes the open hint on Escape, a press elsewhere, a scroll or a route change. */
function useDismiss(open: boolean, anchor: HTMLElement | null, close: () => void) {
  useEffect(() => {
    if (!open) {
      return undefined
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        close()
      }
    }
    const onPress = (event: Event) => {
      if (!(event.target instanceof Node && anchor?.contains(event.target) === true)) {
        close()
      }
    }
    const events: [string, EventListener][] = [
      ['keydown', onKey as EventListener],
      ['pointerdown', onPress],
      ['scroll', close],
      ['hashchange', close],
    ]
    for (const [name, listener] of events) {
      window.addEventListener(name, listener, true)
    }
    return () => {
      for (const [name, listener] of events) {
        window.removeEventListener(name, listener, true)
      }
    }
  }, [open, anchor, close])
}

/** Open state with a hover delay, one hint open at a time. */
function useHintOpen(slow: boolean) {
  const [open, setOpen] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const close = useCallback(() => {
    clearTimeout(timer.current)
    setOpen(false)
  }, [])
  const show = useCallback(() => {
    clearTimeout(timer.current)
    if (shown.close !== close) {
      shown.close?.()
    }
    shown.close = close
    setOpen(true)
  }, [close])
  const later = useCallback(
    (anchor: HTMLElement) => {
      clearTimeout(timer.current)
      const delay = slow ? SLOW_MS : DELAY_MS
      const wait = Date.now() - shown.closedAt < SKIP_MS ? 0 : delay
      timer.current = setTimeout(() => {
        if (anchor.querySelector('[data-hint]:hover') === null) {
          show()
        }
      }, wait)
    },
    [show, slow],
  )
  useEffect(() => {
    if (!open && shown.close === close) {
      shown.close = null
      shown.closedAt = Date.now()
    }
  }, [open, close])
  useEffect(
    () => () => {
      clearTimeout(timer.current)
    },
    [],
  )
  return { open, show, later, close }
}

/** Explains a short label on hover, keyboard focus and a long press; empty text adds nothing. */
export function Hint({
  text,
  side = 'bottom',
  slow = false,
  children,
}: {
  text: ReactNode
  side?: HintSide | undefined
  /** Waits as a native tooltip does, for a whole row or a cut-off text the pointer passes over. */
  slow?: boolean
  children: ReactElement
}) {
  const child = children as ReactElement<ChildProps>
  const id = useId()
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const { open, show, later, close } = useHintOpen(slow)
  const hold = useTouchHold(show)
  useDismiss(open, anchor, close)
  const childRef = child.props.ref
  const ref = useCallback(
    (element: HTMLElement | null) => {
      setAnchor(element)
      assignRef(childRef, element)
    },
    [childRef],
  )
  const empty = text === undefined || text === null || text === ''
  const { props } = child
  const mouse = (event: PointerEvent) => event.pointerType !== 'touch' && !empty
  const said = typeof text === 'string' && text !== props['aria-label'] && text !== props.children
  return (
    <>
      {cloneElement(child, {
        ref,
        'aria-describedby': open ? id : props['aria-describedby'],
        'aria-description': said ? text : props['aria-description'],
        'data-hint': empty ? props['data-hint'] : '',
        onPointerEnter: both(props.onPointerEnter, (event) => {
          if (mouse(event) && anchor !== null) {
            later(anchor)
          }
        }),
        onPointerLeave: both(props.onPointerLeave, (event) => {
          if (mouse(event)) {
            close()
          }
        }),
        onPointerDown: both(props.onPointerDown, (event) => {
          if (mouse(event)) {
            close()
          }
          if (!empty && !pressed.has(event.nativeEvent)) {
            pressed.add(event.nativeEvent)
            hold.onPointerDown(event)
          }
        }),
        onPointerMove: both(props.onPointerMove, hold.onPointerMove),
        onPointerUp: both(props.onPointerUp, hold.onPointerUp),
        onPointerCancel: both(props.onPointerCancel, hold.onPointerCancel),
        onContextMenu: both(props.onContextMenu, hold.onContextMenu),
        onClickCapture: both(props.onClickCapture, hold.onClickCapture),
        onFocus: both(props.onFocus, (event) => {
          if (!empty && !quietFocus(event)) {
            show()
          }
        }),
        onBlur: both(props.onBlur, close),
      })}
      {open && !empty && anchor !== null && (
        <HintBubble id={id} anchor={anchor} side={side}>
          {text}
        </HintBubble>
      )}
    </>
  )
}
