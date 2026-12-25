import { useEffect, useRef } from 'react'
import { cardSeen } from '@/lib/decision-seen'
import { observeCard } from '@/lib/observe-card'
import { noticeDismissals } from '@/lib/request-notices'

/** One question field is enough to count its whole group. Toasts never use this hook. */
export function useSeenCard<T extends Element>(key: string, noticeKey = key) {
  const ref = useRef<T>(null)
  useEffect(() => {
    const el = ref.current
    if (el === null || typeof IntersectionObserver === 'undefined') {
      return
    }
    return observeCard(el, () => {
      noticeDismissals.dismiss([key])
      cardSeen(noticeKey)
    })
  }, [key, noticeKey])
  return ref
}
