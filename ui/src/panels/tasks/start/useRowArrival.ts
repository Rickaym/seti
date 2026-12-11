import { useCallback } from 'react'
import { CALM_EASE, DOCK_MS, prefersReducedMotion, typeIn } from '@/lib/motion'
import { takeArrival } from './handoff'

/**
 * A ref for an agent's sidebar row that, the first time the row of an agent just started here
 * mounts, slides it into its group and types its name in, instead of popping it in.
 */
export function useRowArrival(taskId: string) {
  return useCallback(
    (row: HTMLElement | null) => {
      if (row === null || !takeArrival(taskId)) {
        return
      }
      const moves = prefersReducedMotion()
        ? [{ opacity: 0 }, { opacity: 1 }]
        : [
            { opacity: 0, transform: 'translateY(-6px)' },
            { opacity: 1, transform: 'none' },
          ]
      row.animate(moves, { duration: DOCK_MS, easing: CALM_EASE })
      const title = row.querySelector('[data-row-title]')
      if (title !== null) {
        typeIn(title, title.textContent.length)
      }
    },
    [taskId],
  )
}
