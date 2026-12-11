import { useSyncExternalStore } from 'react'

/** What the agent list shows besides its rows, set from its menus and the palette. */
export interface ListView {
  /** The archived agents in place of the active ones. */
  archived: boolean
  /** Archive on every row of the active list. */
  archiving: boolean
  /** The import dialog is open. */
  importing: boolean
}

const listeners = new Set<() => void>()
let view: ListView = { archived: false, archiving: false, importing: false }

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Changes what the list shows; the archived view and Archive on every row exclude each other. */
export function setListView(change: Partial<ListView>): void {
  const next = { ...view, ...change }
  if (change.archived === true) {
    next.archiving = false
  }
  if (change.archiving === true) {
    next.archived = false
  }
  view = next
  for (const listener of listeners) {
    listener()
  }
}

export const useListView = (): ListView => useSyncExternalStore(subscribe, () => view)
