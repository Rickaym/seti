import { useEffect, useReducer, type FocusEvent, type KeyboardEvent, type RefObject } from 'react'
import { closedDisclosure, disclosureReducer, isOpen } from './disclosure'

/**
 * Opens on keyboard focus or a click inside `root`, without ever moving focus itself.
 * `panel` is details rendered outside `root`, such as a sheet.
 */
export function useDisclosure(root: RefObject<HTMLElement | null>, panel?: RefObject<HTMLElement | null>) {
  const [state, send] = useReducer(disclosureReducer, closedDisclosure)
  const open = isOpen(state)

  useEffect(() => {
    if (!state.pinned) {
      return undefined
    }
    const onPointerDown = (e: globalThis.PointerEvent) => {
      const inside = (area: RefObject<HTMLElement | null> | undefined) =>
        e.target instanceof Node && area?.current?.contains(e.target) === true
      if (e.target instanceof Node && !inside(root) && !inside(panel)) {
        send({ type: 'dismiss' })
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
    }
  }, [state.pinned, root, panel])

  const handlers = {
    onFocus: (e: FocusEvent) => {
      if (e.target.matches(':focus-visible')) {
        send({ type: 'focus', inside: true })
      }
    },
    onBlur: (e: FocusEvent) => {
      const next = e.relatedTarget
      if (!(next instanceof Node && e.currentTarget.contains(next))) {
        send({ type: 'focus', inside: false })
      }
    },
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key === 'Escape' && open) {
        e.preventDefault()
        send({ type: 'dismiss' })
      }
    },
  }

  return {
    open,
    handlers,
    toggle: () => {
      send({ type: 'toggle' })
    },
    close: () => {
      send({ type: 'dismiss' })
    },
  }
}
