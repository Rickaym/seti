import { useLayoutEffect, useState, type RefObject } from 'react'

/** The protocol the page talks to Seti over; a service worker hides it on the navigation entry. */
export function connectionProtocol(): string {
  const entries = [
    ...performance.getEntriesByType('navigation'),
    ...performance.getEntriesByType('resource'),
  ] as PerformanceResourceTiming[]
  return entries.find((entry) => entry.nextHopProtocol !== '')?.nextHopProtocol ?? ''
}

export const ANNOUNCER_ID = 'agent-grid-announcer'

/** Tells screen readers what a grid action did, through the grid's status region. */
export function announce(text: string): void {
  const region = document.getElementById(ANNOUNCER_ID)
  if (region === null) {
    return
  }
  region.textContent = ''
  requestAnimationFrame(() => {
    region.textContent = text
  })
}

export const panelElement = (id: string): HTMLElement | null =>
  document.querySelector<HTMLElement>(`[data-grid-panel="${id}"]`)

/** How long a reveal waits for a panel that has not rendered yet. */
const REVEAL_WAIT_MS = 5000

/** Stops the reveal still waiting for its panel; a newer reveal replaces it. */
let stopWaiting = (): void => undefined

function scrollToPanel(root: HTMLElement): void {
  const area = root.closest('[data-grid-area]')
  if (area === null) {
    return
  }
  const panel = root.getBoundingClientRect()
  const view = area.getBoundingClientRect()
  if (panel.bottom <= view.top || panel.top >= view.bottom) {
    root.scrollIntoView({ block: 'nearest' })
  }
}

/**
 * Scrolls the grid to a panel that lies wholly out of view, such as one on the next screen. A
 * panel just added may render after the caller asks, so the reveal waits for it to appear.
 */
export function revealPanel(id: string): void {
  stopWaiting()
  const now = panelElement(id)
  if (now !== null) {
    scrollToPanel(now)
    return
  }
  const observer = new MutationObserver(() => {
    const root = panelElement(id)
    if (root !== null) {
      stop()
      scrollToPanel(root)
    }
  })
  const timer = window.setTimeout(() => {
    stop()
  }, REVEAL_WAIT_MS)
  const stop = () => {
    observer.disconnect()
    window.clearTimeout(timer)
  }
  stopWaiting = stop
  observer.observe(document.body, { childList: true, subtree: true })
}

/** Focuses the panel's reply box, or the panel itself when it has none. */
export function focusInto(id: string): void {
  const root = panelElement(id)
  if (root === null) {
    return
  }
  const inputs = [...root.querySelectorAll<HTMLElement>('[data-primary-input="true"]')]
  const input = inputs.find((element) => element.checkVisibility())
  ;(input ?? root).focus({ preventScroll: true })
}

/** The page shows the Agents section, which an empty address opens too. */
export function onAgentsPage(): boolean {
  const { hash } = window.location
  return hash === '' || hash === '#' || hash === '#agents' || hash.startsWith('#agents/')
}

/** Points the address at the focused panel's agent without adding a history entry. */
export function showInAddress(id: string | null): void {
  const hash = id === null ? '#agents' : `#agents/${id}`
  if (window.location.hash !== hash) {
    window.location.replace(hash)
  }
}

export function useRoom(element: RefObject<HTMLElement | null>): { width: number; height: number } {
  const [room, setRoom] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const target = element.current
    if (target === null) {
      return undefined
    }
    const observer = new ResizeObserver(([entry]) => {
      if (entry !== undefined) {
        const { width, height } = entry.contentRect
        setRoom((prev) => (prev.width === width && prev.height === height ? prev : { width, height }))
      }
    })
    observer.observe(target)
    return () => {
      observer.disconnect()
    }
  }, [element])
  return room
}
