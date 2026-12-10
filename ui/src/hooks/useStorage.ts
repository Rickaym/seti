import type { StorageOverview } from '@seti/shared'
import { useEffect } from 'react'
import { usePolled } from '@/hooks/usePolled'
import { createPolledResource } from '@/lib/polled'

/** Sizes change only when something is measured, so the page asks rarely unless a walk runs. */
const IDLE_POLL_MS = 30_000
const MEASURING_POLL_MS = 4000
/** A removal of orphans shows its progress about every second. */
const REMOVING_POLL_MS = 1000

const storage = createPolledResource<StorageOverview>('/storage', IDLE_POLL_MS)

export function useStorage() {
  const state = usePolled(storage)
  const removing = state.data?.removal?.finished_at === null
  const measuring = state.data?.measuring === true
  let every: number | null = measuring ? MEASURING_POLL_MS : null
  if (removing) {
    every = REMOVING_POLL_MS
  }
  useEffect(() => {
    if (every === null) {
      return undefined
    }
    const timer = setInterval(storage.refresh, every)
    return () => {
      clearInterval(timer)
    }
  }, [every])
  return state
}

export const refreshStorage = () => {
  storage.refresh()
}
