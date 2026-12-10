import { useSyncExternalStore } from 'react'

/** The Calm sidebar's takeover: the elements it lends and the area that holds it now. */
interface TakeoverState {
  /** Under the Back row, for the area's list. */
  slot: HTMLElement | null
  /** At the Back row's end, for the area's buttons. */
  actions: HTMLElement | null
  title: string | null
}

let state: TakeoverState = { slot: null, actions: null, title: null }
const listeners = new Set<() => void>()

export function setTakeover(next: Partial<TakeoverState>): void {
  const merged = { ...state, ...next }
  if (merged.slot === state.slot && merged.actions === state.actions && merged.title === state.title) {
    return
  }
  state = merged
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

const read = () => state

/** The elements the sidebar lends and the area that holds it now. */
export const useTakeover = (): TakeoverState => useSyncExternalStore(subscribe, read)

/** Hands the sidebar's list element to the store; the sidebar passes it as a ref. */
export const lendTakeoverSlot = (slot: HTMLElement | null) => {
  setTakeover({ slot })
}

/** Hands the element at the Back row's end to the store. */
export const lendTakeoverActions = (actions: HTMLElement | null) => {
  setTakeover({ actions })
}

/** The title of the area that holds the sidebar now, as in Settings; null while none does. */
export const useTakeoverTitle = (): string | null => useTakeover().title
