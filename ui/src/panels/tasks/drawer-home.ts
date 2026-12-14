import { useSyncExternalStore } from 'react'
import type { TerminalPlace } from '@/panels/terminal/terminal-list'
import { newTerminal } from '@/panels/terminal/terminal-sources'

/** Where the plus's Home starts a shell, named for the tab it shows as. */
export const HOME_TAB: TerminalPlace = { taskId: null, name: 'Home' }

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

/** Starts a shell in the home folder and picks it for the next Terminal tab that shows. */
export function startHomeTerminal(): boolean {
  const terminal = newTerminal(HOME_TAB)
  if (terminal !== null) {
    drawerHome.set(terminal.id)
  }
  return terminal !== null
}
