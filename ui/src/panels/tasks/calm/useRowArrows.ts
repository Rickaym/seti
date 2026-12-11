import { useEffect, type RefObject } from 'react'

const STEPS: Record<string, (from: number, last: number) => number> = {
  ArrowDown: (from, last) => Math.min(from + 1, last),
  ArrowUp: (from) => Math.max(from - 1, 0),
  Home: () => 0,
  End: (_from, last) => last,
}

/** Up, Down, Home and End move focus between the agent rows inside the container, across groups. */
export function useRowArrows(container: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const element = container.current
    if (element === null) {
      return undefined
    }
    const onKey = (event: KeyboardEvent) => {
      const step = STEPS[event.key]
      if (step === undefined || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
        return
      }
      const rows = [...element.querySelectorAll<HTMLElement>('[data-row-nav]')].filter(
        (row) => row.offsetParent !== null,
      )
      const from = rows.findIndex((row) => row === event.target)
      if (from === -1) {
        return
      }
      event.preventDefault()
      const target = rows[step(from, rows.length - 1)]
      target?.scrollIntoView({ block: 'nearest' })
      target?.focus()
    }
    element.addEventListener('keydown', onKey)
    return () => {
      element.removeEventListener('keydown', onKey)
    }
  }, [container])
}
