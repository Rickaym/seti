import { useEffect, useSyncExternalStore } from 'react'

let holders = 0
const listeners = new Set<() => void>()

const notify = () => {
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

/** While `on`, an agent's Calm right panel holds the group chat in its own slot. */
export function useHoldTeamSlot(on: boolean): void {
  useEffect(() => {
    if (!on) {
      return undefined
    }
    holders += 1
    notify()
    return () => {
      holders -= 1
      notify()
    }
  }, [on])
}

/** True while an agent's right panel holds the group chat, so the frame draws none of its own. */
export const useTeamSlotHeld = (): boolean => useSyncExternalStore(subscribe, () => holders > 0)
