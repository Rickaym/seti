import { useSyncExternalStore } from 'react'
import { readStored, writeStored } from '@/lib/dismissals'

const KEY = 'seti.agents.folded'
/** Folds kept, newest last; older ones belong to folders long renamed or emptied. */
const KEPT = 200

const listeners = new Set<() => void>()
let folded: ReadonlySet<string> | null = null

function load(): ReadonlySet<string> {
  try {
    const parsed: unknown = JSON.parse(readStored(KEY) ?? '[]')
    return new Set(Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'string') : [])
  } catch {
    return new Set()
  }
}

const current = (): ReadonlySet<string> => {
  folded ??= load()
  return folded
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** A folder's fold id: its workspace and its path without case. */
export const foldId = (workspaceId: string, key: string): string => `${workspaceId}:${key}`

/** Folds a folder of the list or opens it again, kept in this browser. */
export function setFolded(id: string, on: boolean): void {
  const now = current()
  if (now.has(id) === on) {
    return
  }
  const next = new Set(now)
  if (on) {
    next.add(id)
  } else {
    next.delete(id)
  }
  folded = next
  writeStored(KEY, JSON.stringify([...next].slice(-KEPT)))
  for (const listener of listeners) {
    listener()
  }
}

/** The folded folders of every workspace, by `foldId`. */
export const useFolded = (): ReadonlySet<string> => useSyncExternalStore(subscribe, current)
