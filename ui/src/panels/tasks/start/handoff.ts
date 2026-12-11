import { useSyncExternalStore } from 'react'

/**
 * The new agent whose start page still shows at its address, until the page hands its place to
 * the agent's own view. Agents started here also arrive in the sidebar rather than appear.
 */
let current: string | null = null
const listeners = new Set<() => void>()
const arriving = new Set<string>()

function set(next: string | null): void {
  current = next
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

/** The agent whose start page still holds its address, or null. */
export const useHandoff = () =>
  useSyncExternalStore(
    subscribe,
    () => current,
    () => null,
  )

export function beginHandoff(taskId: string): void {
  arriving.add(taskId)
  set(taskId)
}

export function endHandoff(taskId: string): void {
  if (current === taskId) {
    set(null)
  }
}

/** Whether `taskId` was just started here; true once, so a later remount of its row stays still. */
export function takeArrival(taskId: string): boolean {
  return arriving.delete(taskId)
}
