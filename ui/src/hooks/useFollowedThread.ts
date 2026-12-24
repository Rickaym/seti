import type { ListedThread } from '@seti/shared'
import { useEffect, useState } from 'react'
import { apiGet } from '@/api'

const KEEP_MS = 60_000
const loads = new Map<string, { at: number; threads: Promise<ListedThread[]> }>()

/** The agent's followed threads, fetched at most once a minute for every update that asks. */
async function threadsOf(taskId: string): Promise<ListedThread[]> {
  const known = loads.get(taskId)
  if (known !== undefined && Date.now() - known.at < KEEP_MS) {
    return known.threads
  }
  const threads = apiGet<ListedThread[]>(`/tasks/${taskId}/threads`).catch((): ListedThread[] => [])
  loads.set(taskId, { at: Date.now(), threads })
  return threads
}

/** The followed thread an update came from, with its title when Seti knows it; null until read. */
export function useFollowedThread(taskId: string, followId: number): ListedThread | null {
  const [thread, setThread] = useState<ListedThread | null>(null)
  useEffect(() => {
    let current = true
    void threadsOf(taskId).then((threads) => {
      if (current) {
        setThread(threads.find((one) => one.id === followId) ?? null)
      }
    })
    return () => {
      current = false
    }
  }, [taskId, followId])
  return thread
}
