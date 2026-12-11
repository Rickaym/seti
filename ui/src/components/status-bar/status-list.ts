import { useSyncExternalStore } from 'react'

let open = false
const listeners = new Set<() => void>()

/** Opens or closes the Status list wherever the frame draws it: a popover or a sheet. */
export function setStatusListOpen(next: boolean): void {
  if (next === open) {
    return
  }
  open = next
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

/** Whether the Status list is open; one place per frame draws it. */
export const useStatusListOpen = (): boolean => useSyncExternalStore(subscribe, () => open)
