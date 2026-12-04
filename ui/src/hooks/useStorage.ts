import type { StorageOverview } from '@seti/shared'
import { useEffect } from 'react'
import { usePolled } from '@/hooks/usePolled'
import { createPolledResource } from '@/lib/polled'

/** Sizes change only when something is measured, so the page asks rarely unless a walk runs. */
const IDLE_POLL_MS = 30_000
const MEASURING_POLL_MS = 4000

const storage = createPolledResource<StorageOverview>('/storage', IDLE_POLL_MS)

export function useStorage() {
  const state = usePolled(storage)
  const measuring = state.data?.measuring === true
  useEffect(() => {
    if (!measuring) {
      return undefined
    }
    const timer = setInterval(storage.refresh, MEASURING_POLL_MS)
    return () => {
      clearInterval(timer)
    }
  }, [measuring])
  return state
}

export const refreshStorage = () => {
  storage.refresh()
}
