import { useSyncExternalStore } from 'react'
import { useCalmLayout } from '@/components/theme/layout'
import { mediaSignal, useNarrow } from '@/hooks/useMedia'
import { createLentSlot } from '@/lib/lent-slot'

const SIDEBAR_KEY = 'seti.calm.sidebar'

/** Below this width the sidebar starts as a rail, so the page keeps the room it needs. */
const ROOMY = mediaSignal('(width >= 68.75rem)')

type Shape = 'open' | 'rail'

const listeners = new Set<() => void>()
let chosen: Shape | null = null

function stored(): Shape | null {
  try {
    const value = localStorage.getItem(SIDEBAR_KEY)
    return value === 'open' || value === 'rail' ? value : chosen
  } catch {
    return chosen
  }
}

const shape = (): Shape => stored() ?? (ROOMY.get() ? 'open' : 'rail')

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  const unwatch = ROOMY.subscribe(listener)
  return () => {
    listeners.delete(listener)
    unwatch()
  }
}

/** Collapses the Calm sidebar to its rail or opens it again, kept in this browser. */
export function toggleCalmSidebar(): void {
  chosen = shape() === 'open' ? 'rail' : 'open'
  try {
    localStorage.setItem(SIDEBAR_KEY, chosen)
  } catch {
    // Blocked storage keeps the choice for this visit only.
  }
  for (const listener of listeners) {
    listener()
  }
}

/** Whether the Calm sidebar shows in full; false while it is a rail. */
export const useCalmSidebarOpen = (): boolean => useSyncExternalStore(subscribe, shape) === 'open'

/**
 * Whether the Calm sidebar holds a page's list, such as the agents or the settings pages, so the
 * page leaves its own list pane out. It does only in Calm, on a wide screen, while open in full.
 */
export function useListsInSidebar(): boolean {
  const [calm] = useCalmLayout()
  const narrow = useNarrow()
  const open = useCalmSidebarOpen()
  return calm && !narrow && open
}

/** Whether the Calm sidebar holds the agents, as a list or, collapsed, as a rail of glyphs. */
export function useAgentsInSidebar(): boolean {
  const [calm] = useCalmLayout()
  const narrow = useNarrow()
  return calm && !narrow
}

/** The row atop the full sidebar where the agent list puts its workspace switcher. */
export const { lend: lendWorkspaceRow, useSlot: useWorkspaceRow } = createLentSlot()
