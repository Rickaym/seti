import { useEffect, useRef } from 'react'
import { refreshNotifications } from '@/hooks/useNotifications'
import { currentRequestTags, useRequests } from '@/hooks/useRequests'
import { openedTag } from '@/lib/decision-link'
import { reconcileDecisions, reportSeen } from '@/lib/decision-seen'
import type { Route } from '@/lib/route'

/** Mounted after login. A cold launch, a running PWA and Android all carry the tag in the hash. */
export function useDecisionNotifications(route: Route) {
  const tag = openedTag(route)
  const last = useRef<string | null>(null)
  useEffect(() => {
    if (tag !== null && last.current !== tag) {
      void reportSeen(tag, true).then(() => {
        if (tag.startsWith('test-')) {
          refreshNotifications()
        }
      })
    }
    last.current = tag
  }, [tag])

  const { requests, loaded } = useRequests()
  useEffect(() => {
    if (!loaded || !('serviceWorker' in navigator)) {
      return
    }
    const reconcile = () => {
      if (document.visibilityState === 'visible') {
        void reconcileDecisions(currentRequestTags).catch(() => undefined)
      }
    }
    reconcile()
    document.addEventListener('visibilitychange', reconcile)
    return () => {
      document.removeEventListener('visibilitychange', reconcile)
    }
  }, [loaded, requests])
}
