/** Dismissals kept, newest last; anything this old has long left its list. */
const KEPT = 200

export function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

export function writeStored(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    // Storage can be blocked; dismissals then last for this visit only.
  }
}

function load(key: string): ReadonlySet<string> {
  try {
    const parsed: unknown = JSON.parse(readStored(key) ?? '[]')
    return new Set(Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'string') : [])
  } catch {
    return new Set()
  }
}

/** Ids this browser dismissed for good, kept under `key`, with a listener for each change. */
export interface Dismissals {
  get: () => ReadonlySet<string>
  subscribe: (listener: () => void) => () => void
  dismiss: (ids: readonly string[]) => void
}

export function createDismissals(key: string): Dismissals {
  let ids: ReadonlySet<string> | null = null
  const listeners = new Set<() => void>()
  const get = () => {
    ids ??= load(key)
    return ids
  }
  return {
    get,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    dismiss: (dismissed) => {
      const current = get()
      if (dismissed.every((id) => current.has(id))) {
        return
      }
      const next = new Set([...current, ...dismissed])
      ids = next
      writeStored(key, JSON.stringify([...next].slice(-KEPT)))
      for (const listener of listeners) {
        listener()
      }
    },
  }
}
