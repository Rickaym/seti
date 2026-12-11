import { useSyncExternalStore } from 'react'

let box: HTMLElement | null = null
const listeners = new Set<() => void>()

/**
 * Lends the box where the EA item sits between calls: the Status section's, at the sidebar's
 * foot or under More. The section passes it as a ref; the sky keeps the item itself.
 */
export function lendEaBox(next: HTMLElement | null): void {
  if (next === box) {
    return
  }
  box = next
  for (const listener of listeners) {
    listener()
  }
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** The box the Status section lends the EA item, or null while no section shows. */
export const useEaBox = (): HTMLElement | null => useSyncExternalStore(subscribe, () => box)
