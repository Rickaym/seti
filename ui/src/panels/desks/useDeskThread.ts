import type { DeskThread } from '@seti/shared'
import { useCallback, useEffect, useState } from 'react'
import { apiGet, errorText } from '@/api'

/** How often an open desk reads its conversation again while the page shows. */
const EVERY_MS = 3000

/** The desk's thread, read now, again every few seconds while the page is visible, and on reload. */
export function useDeskThread(taskId: string) {
  const [thread, setThread] = useState<DeskThread | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [asked, setAsked] = useState(0)
  useEffect(() => {
    let live = true
    const read = () => {
      apiGet<DeskThread>(`/tasks/${taskId}/desk/thread`)
        .then((found) => {
          if (live) {
            setThread(found)
            setError(null)
          }
        })
        .catch((e: unknown) => {
          if (live) {
            setError(errorText(e))
          }
        })
    }
    read()
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        read()
      }
    }, EVERY_MS)
    return () => {
      live = false
      window.clearInterval(timer)
    }
  }, [taskId, asked])
  const reload = useCallback(() => {
    setAsked((n) => n + 1)
  }, [])
  return { thread, error, reload }
}
