import type { DoctorItem } from '@seti/shared'
import { useEffect, useSyncExternalStore } from 'react'

const DISMISSED_KEY = 'seti.first-day.dismissed'

/** Every missing item while any is new since the card was dismissed; none otherwise. */
export function shownItems(missing: readonly DoctorItem[], dismissed: readonly string[]): DoctorItem[] {
  return missing.some((item) => !dismissed.includes(item.id)) ? [...missing] : []
}

/** The dismissed ids still missing, so an item that passes and later fails again counts as new. */
export const stillDismissed = (dismissed: readonly string[], missing: readonly DoctorItem[]): string[] =>
  dismissed.filter((id) => missing.some((item) => item.id === id))

const listeners = new Set<() => void>()
let cached: { raw: string | null; ids: string[] } = { raw: null, ids: [] }

function readRaw(): string | null {
  try {
    return localStorage.getItem(DISMISSED_KEY)
  } catch {
    return null
  }
}

function parse(raw: string | null): string[] {
  try {
    const value: unknown = JSON.parse(raw ?? '[]')
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return []
  }
}

/** The ids dismissed in this browser, the same array until they change. */
function dismissedIds(): string[] {
  const raw = readRaw()
  if (raw !== cached.raw) {
    cached = { raw, ids: parse(raw) }
  }
  return cached.ids
}

function setDismissed(ids: readonly string[]): void {
  try {
    if (ids.length === 0) {
      localStorage.removeItem(DISMISSED_KEY)
    } else {
      localStorage.setItem(DISMISSED_KEY, JSON.stringify(ids))
    }
  } catch {
    return
  }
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

/** What the first-day card shows from `missing`, and how to dismiss it until something new fails. */
export function useFirstDay(missing: readonly DoctorItem[] | undefined): {
  items: DoctorItem[]
  dismiss: () => void
} {
  const dismissed = useSyncExternalStore(subscribe, dismissedIds, dismissedIds)
  useEffect(() => {
    if (missing !== undefined && stillDismissed(dismissed, missing).length !== dismissed.length) {
      setDismissed(stillDismissed(dismissed, missing))
    }
  }, [missing, dismissed])
  return {
    items: missing === undefined ? [] : shownItems(missing, dismissed),
    dismiss: () => {
      setDismissed((missing ?? []).map((item) => item.id))
    },
  }
}
