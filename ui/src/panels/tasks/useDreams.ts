import type { DreamSettings } from '@seti/shared'
import { useCallback, useEffect, useState } from 'react'
import { apiGet, apiPut, errorText } from '@/api'
import { toast } from '@/lib/toast'

/** Whether nightly Dreaming covers the agent: Dreaming's switch, and the agent's own. */
export function useNightly(taskId: string, open: boolean) {
  const [state, setState] = useState<{ enabled: boolean; on: boolean } | null>(null)

  useEffect(() => {
    if (!open) {
      return
    }
    Promise.all([apiGet<DreamSettings>('/dreams/settings'), apiGet<{ tasks: string[] }>('/dreams/off')]).then(
      ([settings, off]) => {
        setState({ enabled: settings.enabled, on: !off.tasks.includes(taskId) })
      },
      (e: unknown) => toast.error(errorText(e)),
    )
  }, [taskId, open])

  const switchTo = useCallback(
    (on: boolean) => {
      apiPut(`/tasks/${taskId}/dreaming`, { on })
        .then(() => {
          setState((current) => current && { ...current, on })
        })
        .catch((e: unknown) => toast.error(errorText(e)))
    },
    [taskId],
  )

  return { nightly: state, switchTo }
}
