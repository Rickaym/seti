import { CALL_HOLD_PATH, type CallHold } from '@seti/shared'
import { useEffect, useState } from 'react'
import { apiGet } from '@/api'

/** Whether the Android app holds the call now, from its last poll; null until Seti answers. */
export function useCallHold(asked: boolean): CallHold | null {
  const [hold, setHold] = useState<CallHold | null>(null)
  useEffect(() => {
    if (!asked) {
      return undefined
    }
    const abort = new AbortController()
    apiGet<CallHold>(CALL_HOLD_PATH.replace(/^\/api/, ''), abort.signal).then(setHold, () => undefined)
    return () => {
      abort.abort()
    }
  }, [asked])
  return hold
}
