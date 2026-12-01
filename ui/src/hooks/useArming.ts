import { useEffect, useState } from 'react'
import { ARM_MS, createArming, type Arming } from '@/lib/arming'

/** A notification's arming: unarmed for `ARM_MS` after it appears and after each `layout` change. */
export function useArming(layout: number | string): { armed: boolean; guard: Arming['guard'] } {
  const [arming] = useState(() => createArming())
  const [armedFor, setArmedFor] = useState<number | string | null>(null)
  useEffect(() => {
    arming.shift()
    const timer = window.setTimeout(() => {
      setArmedFor(layout)
    }, ARM_MS)
    return () => {
      window.clearTimeout(timer)
    }
  }, [arming, layout])
  return { armed: armedFor === layout, guard: arming.guard }
}
