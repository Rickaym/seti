import type { DeskThread } from '@seti/shared'
import { useCallback, useEffect, useRef, useState } from 'react'
import { errorText } from '@/api'
import { getIfChanged } from '@/lib/conditional-get'

/** How often an open desk asks whether its conversation changed: often while a turn works. */
const WORKING_MS = 3000
const IDLE_MS = 10_000

/**
 * The desk's thread, read now and again while the page is visible: every few seconds while a
 * submission's turn works, less often otherwise. Each read sends the tag of the thread it holds,
 * so an unchanged thread costs a 304 with no body.
 */
export function useDeskThread(taskId: string) {
  const [thread, setThread] = useState<DeskThread | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [asked, setAsked] = useState(0)
  const tag = useRef<string | null>(null)
  const working = thread?.working === true
  useEffect(() => {
    const stop = new AbortController()
    const read = () => {
      getIfChanged(`/tasks/${taskId}/desk/thread`, tag.current, stop.signal)
        .then((found) => {
          if (found !== null) {
            tag.current = found.etag
            setThread(found.data as DeskThread)
          }
          setError(null)
        })
        .catch((e: unknown) => {
          if (!stop.signal.aborted) {
            setError(errorText(e))
          }
        })
    }
    read()
    const timer = window.setInterval(
      () => {
        if (document.visibilityState === 'visible') {
          read()
        }
      },
      working ? WORKING_MS : IDLE_MS,
    )
    return () => {
      stop.abort()
      window.clearInterval(timer)
    }
  }, [taskId, asked, working])
  const reload = useCallback(() => {
    setAsked((n) => n + 1)
  }, [])
  return { thread, error, reload }
}
