import { useSyncExternalStore } from 'react'
import { drawerHome, startHomeTerminal } from '@/panels/tasks/drawer-home'
import { knownTerminals } from './terminal-sources'

let open = false
const listeners = new Set<() => void>()

/** Opens or closes the home terminal, which every frame draws in one place. */
export function setHomeTerminalOpen(next: boolean): void {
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

export const useHomeTerminalOpen = (): boolean => useSyncExternalStore(subscribe, () => open)

/**
 * Shows the home shell picked last, else this device's newest home shell, else a new one, so
 * opening it again returns to the same shell and its output.
 */
export function openHomeTerminal(): void {
  const homes = knownTerminals().filter((terminal) => terminal.task === null)
  const shell = homes.find((terminal) => terminal.id === drawerHome.get()) ?? homes.at(-1)
  if (shell !== undefined) {
    drawerHome.set(shell.id)
  } else if (!startHomeTerminal()) {
    return
  }
  setHomeTerminalOpen(true)
}
