import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import { stackItems } from '@/lib/notice-stack'
import { noticeDismissals } from '@/lib/request-notices'
import type { Route } from '@/lib/route'
import { settleToast, toast, toastNotices } from '@/lib/toast'
import { useAnswered, useRequestNotices } from './use-request-notices'

/** Every notice this page shows now, oldest first, with what answers and dismisses them. */
export function useNoticeEntries(route: Route) {
  const { wanted, shown: onScreen, scope } = useRequestNotices(route)
  const { answered, settle, drop } = useAnswered()
  const toasts = useSyncExternalStore(toastNotices.subscribe, toastNotices.get, toastNotices.get)
  const items = useMemo(
    () => stackItems({ wanted, answered: [...answered.values()].map(({ item }) => item), toasts, scope, onScreen }),
    [wanted, answered, toasts, scope, onScreen],
  )
  useEffect(() => {
    for (const notice of toasts) {
      if (notice.taskId !== null && onScreen.has(notice.taskId)) {
        settleToast(notice.key)
      }
    }
  }, [toasts, onScreen])
  const dismiss = useCallback(
    (key: string) => {
      drop(key)
      if (toastNotices.get().some((notice) => notice.key === key)) {
        toast.dismiss(key)
      } else {
        noticeDismissals.dismiss([key])
      }
    },
    [drop],
  )
  return { items, answered, settle, drop, dismiss }
}

export type NoticeEntries = ReturnType<typeof useNoticeEntries>
