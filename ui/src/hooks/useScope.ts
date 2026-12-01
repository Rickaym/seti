import { NO_REQUESTS, requestCount, type PendingRequests } from '@seti/shared'
import { useMemo } from 'react'
import { useNotifyScope } from '@/hooks/useNotifyScope'
import { useRequests } from '@/hooks/useRequests'
import { useTasks } from '@/hooks/useTasks'
import { useCurrentWorkspace } from '@/hooks/useWorkspaces'
import { attentionScope, scopedRequests, type AttentionScope } from '@/lib/workspace-scope'

/** What this page shows about agents: those in the open workspace, unless the device hears all. */
export function useScope(): AttentionScope {
  const { tasks } = useTasks()
  const { hears } = useNotifyScope()
  return useMemo(() => attentionScope(tasks, hears), [tasks, hears])
}

/** The open workspace's pending requests, as every list shows them; none until the scope is known. */
export function useScopedRequests(): { requests: PendingRequests; loaded: boolean } {
  const { requests, loaded } = useRequests()
  const tasks = useTasks()
  const workspaces = useCurrentWorkspace()
  const scope = useScope()
  const ready = loaded && tasks.loaded && workspaces.loaded
  const scoped = useMemo(() => (ready ? scopedRequests(requests, scope) : NO_REQUESTS), [ready, requests, scope])
  return { requests: scoped, loaded: ready }
}

/** How many requests wait in the open workspace, as the Requests section's count. */
export const useScopedRequestCount = (): number => requestCount(useScopedRequests().requests)
