import { useSyncExternalStore } from 'react'

let picked: string | null = null
const listeners = new Set<() => void>()

/**
 * The home-folder terminal the user shows in agents' Terminal tabs. It is the user's, not an
 * agent's, so it stays picked as the user moves from one agent to the next.
 */
export const drawerHome = {
  subscribe: (listener: () => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  },
  get: () => picked,
  set: (id: string | null) => {
    if (picked === id) {
      return
    }
    picked = id
    for (const listener of listeners) {
      listener()
    }
  },
}

export const useDrawerHome = (): string | null => useSyncExternalStore(drawerHome.subscribe, drawerHome.get)
