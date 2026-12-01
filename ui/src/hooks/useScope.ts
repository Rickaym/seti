import { requestCount, type PendingRequests } from '@seti/shared'
import { useMemo } from 'react'
import { useNotifyScope } from '@/hooks/useNotifyScope'
import { useRequests } from '@/hooks/useRequests'
import { useTasks } from '@/hooks/useTasks'
import { attentionScope, scopedRequests, type AttentionScope } from '@/lib/workspace-scope'

/** What this page shows about agents: those in the open workspace, unless the device hears all. */
export function useScope(): AttentionScope {
  const { tasks } = useTasks()
  const { hears } = useNotifyScope()
  return useMemo(() => attentionScope(tasks, hears), [tasks, hears])
}

/** The pending requests of agents in the open workspace, as every list of them shows them. */
export function useScopedRequests(): { requests: PendingRequests; loaded: boolean } {
  const { requests, loaded } = useRequests()
  const scope = useScope()
  return { requests: useMemo(() => scopedRequests(requests, scope), [requests, scope]), loaded }
}

/** How many requests wait in the open workspace, as the Requests section's count. */
export const useScopedRequestCount = (): number => requestCount(useScopedRequests().requests)
