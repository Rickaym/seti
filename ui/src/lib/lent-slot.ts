import { useSyncExternalStore } from 'react'

/** An element one part of the frame lends, by ref, for another part to draw into. */
export interface LentSlot {
  /** Pass as a ref; React lends the element on mount and takes it back with null. */
  lend: (element: HTMLElement | null) => void
  /** The element lent now, or null while none is. */
  useSlot: () => HTMLElement | null
}

export function createLentSlot(): LentSlot {
  let slot: HTMLElement | null = null
  const listeners = new Set<() => void>()
  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }
  return {
    lend: (element) => {
      if (element === slot) {
        return
      }
      slot = element
      for (const listener of listeners) {
        listener()
      }
    },
    useSlot: () => useSyncExternalStore(subscribe, () => slot),
  }
}
