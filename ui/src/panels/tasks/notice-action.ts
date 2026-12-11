import { useRef, useState } from 'react'
import { errorText } from '@/api'
import { toast } from '@/lib/toast'

/** Runs one of a notice's actions once at a time; a failure stays until dismissed. */
export function useNoticeAction(onChanged: () => void) {
  const [busy, setBusy] = useState(false)
  const sending = useRef(false)
  const run = async (act: () => Promise<void>) => {
    if (sending.current) {
      return
    }
    sending.current = true
    setBusy(true)
    try {
      await act()
      onChanged()
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      sending.current = false
      setBusy(false)
    }
  }
  return { busy, run }
}

/** The notice buttons' size in the Calm layout. */
export const CALM_BUTTON = 'calm:h-9 calm:rounded-[10px] calm:px-3.5 calm:text-ui dense:h-8 dense:px-3'
