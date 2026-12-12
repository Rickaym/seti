import { useSyncExternalStore } from 'react'
import { setStatusListOpen } from '@/components/status-bar/status-list'

let openId: string | null = null
const listeners = new Set<() => void>()
const triggers = new Map<string, () => HTMLElement | null>()

function setOpen(next: string | null): void {
  if (openId !== next) {
    openId = next
    for (const listener of listeners) {
      listener()
    }
  }
}

/** Opens one account item's login switcher, closing any other. */
export function showLoginMenu(id: string): void {
  setOpen(id)
}

/** Closes one account item's login switcher; another item's stays as it is. */
export function closeLoginMenu(id: string): void {
  if (openId === id) {
    setOpen(null)
  }
}

const shows = (element: HTMLElement | null) => element !== null && element.getClientRects().length > 0

const shownId = () => [...triggers].find(([, trigger]) => shows(trigger()))?.[0] ?? null

/**
 * Opens the switcher of the account item on screen, as the Alt chord does. An item folded into
 * the Status list opens the list first, then its row's switcher once the row is drawn.
 */
export function openLoginMenu(): void {
  const id = shownId()
  if (id !== null) {
    setOpen(id)
    return
  }
  setStatusListOpen(true)
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      setOpen(shownId())
    })
  })
}

/** Lists an account item's trigger, so the chord finds the one on screen; returns its removal. */
export function registerLoginTrigger(id: string, trigger: () => HTMLElement | null): () => void {
  triggers.set(id, trigger)
  return () => {
    triggers.delete(id)
    closeLoginMenu(id)
  }
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Whether this account item's login switcher is open. */
export const useLoginMenu = (id: string): boolean => useSyncExternalStore(subscribe, () => openId === id)
