import { useSyncExternalStore } from 'react'

const LAYOUT_KEY = 'seti.layout'

const listeners = new Set<() => void>()
let chosen = false

/** Whether this browser shows the Calm layout; off unless turned on here. */
function calmLayout(): boolean {
  try {
    const stored = localStorage.getItem(LAYOUT_KEY)
    return stored === null ? chosen : stored === 'calm'
  } catch {
    return chosen
  }
}

/** Marks <html> with the layout, which selects the Calm palette and type; classic carries no mark. */
function applyLayout(calm: boolean): void {
  const root = document.documentElement
  if (calm === root.hasAttribute('data-layout')) {
    return
  }
  if (calm) {
    root.setAttribute('data-layout', 'calm')
  } else {
    root.removeAttribute('data-layout')
  }
}

function setCalmLayout(calm: boolean): void {
  chosen = calm
  try {
    localStorage.setItem(LAYOUT_KEY, calm ? 'calm' : 'classic')
  } catch {
    // Blocked storage keeps the choice in memory for this visit.
  }
  applyLayout(calm)
  for (const listener of listeners) {
    listener()
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Puts the stored layout on <html> before the first paint and follows other tabs' changes. */
export function installLayout(): void {
  applyLayout(calmLayout())
  window.addEventListener('storage', (event) => {
    if (event.key === LAYOUT_KEY) {
      applyLayout(calmLayout())
      for (const listener of listeners) {
        listener()
      }
    }
  })
}

/** Whether <html> shows the Calm layout now, for code that reads tokens outside of CSS. */
export const isCalmLayout = (): boolean => document.documentElement.getAttribute('data-layout') === 'calm'

/** The Calm layout switch of this browser, and a setter the whole page follows at once. */
export function useCalmLayout(): [boolean, (calm: boolean) => void] {
  return [useSyncExternalStore(subscribe, calmLayout, calmLayout), setCalmLayout]
}
