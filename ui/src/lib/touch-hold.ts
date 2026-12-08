import { useMemo } from 'react'

/** How long a finger rests on a control before its explanation opens, as Android's long press. */
export const HOLD_MS = 450
const SLOP_PX = 10

interface PointerLike {
  pointerType: string
  clientX: number
  clientY: number
}

interface Cancelable {
  preventDefault: () => void
  stopPropagation: () => void
}

/** Calls `onHold` when a finger rests on the element, swallows that tap, keeps it open on lift. */
export interface HoldHandlers {
  onPointerDown: (event: PointerLike) => void
  onPointerMove: (event: PointerLike) => void
  onPointerUp: () => void
  onPointerCancel: () => void
  onPointerLeave: (event: PointerLike & Cancelable) => void
  onContextMenu: (event: Cancelable) => void
  onClickCapture: (event: Cancelable) => void
}

/** A long press on a touch screen opens; mouse and pen keep hover and focus, and lose nothing. */
export function holdHandlers(onHold: () => void): HoldHandlers {
  let timer: ReturnType<typeof setTimeout> | undefined
  let start: { x: number; y: number } | null = null
  let held = false
  const cancel = () => {
    clearTimeout(timer)
    timer = undefined
    start = null
  }
  const fire = () => {
    cancel()
    held = true
    onHold()
  }
  return {
    onPointerDown: (event) => {
      held = false
      cancel()
      if (event.pointerType === 'touch') {
        start = { x: event.clientX, y: event.clientY }
        timer = setTimeout(fire, HOLD_MS)
      }
    },
    onPointerMove: (event) => {
      if (start !== null && Math.hypot(event.clientX - start.x, event.clientY - start.y) > SLOP_PX) {
        cancel()
      }
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onPointerLeave: (event) => {
      if (event.pointerType === 'touch') {
        event.preventDefault()
      }
    },
    onContextMenu: (event) => {
      if (start !== null) {
        fire()
      }
      if (held) {
        event.preventDefault()
      }
    },
    onClickCapture: (event) => {
      if (held) {
        held = false
        event.preventDefault()
        event.stopPropagation()
      }
    },
  }
}

/** `holdHandlers` kept for the component's life; pass a stable `onHold`, such as a state setter. */
export function useTouchHold(onHold: () => void): HoldHandlers {
  return useMemo(() => holdHandlers(onHold), [onHold])
}
