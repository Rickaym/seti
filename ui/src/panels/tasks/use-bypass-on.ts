import { bypassOn } from '@seti/shared'
import { useEffect, useState } from 'react'

const MAX_TIMER_MS = 2 ** 31 - 1

/** Whether Bypass is on, rendering again the moment it runs out. */
export function useBypassOn(until: string | null): boolean {
  const [, setTick] = useState(0)
  useEffect(() => {
    const left = until === null ? 0 : Date.parse(until) - Date.now()
    if (left <= 0) {
      return undefined
    }
    const timer = setTimeout(
      () => {
        setTick((n) => n + 1)
      },
      Math.min(left + 250, MAX_TIMER_MS),
    )
    return () => {
      clearTimeout(timer)
    }
  }, [until])
  return bypassOn(until)
}
