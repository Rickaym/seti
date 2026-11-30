import { useSyncExternalStore } from 'react'

let height = 0
const listeners = new Set<() => void>()

/** Records how tall the request notifications stand, in pixels. */
export function setNoticeHeight(next: number): void {
  if (next === height) {
    return
  }
  height = next
  for (const listener of listeners) {
    listener()
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** How tall the request notifications stand, so other toasts can stack above them. */
export const useNoticeHeight = (): number => useSyncExternalStore(subscribe, () => height)
