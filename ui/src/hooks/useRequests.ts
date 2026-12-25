import { NO_REQUESTS, requestCount, type PendingRequests } from '@seti/shared'
import { useMemo } from 'react'
import { usePolled } from '@/hooks/usePolled'
import { agentRequests } from '@/lib/agent-requests'
import { decisionTag } from '@/lib/decision-link'
import { createPolledResource } from '@/lib/polled'
import { noticeItems } from '@/lib/request-notices'

const pending = createPolledResource<PendingRequests>('/requests', 5_000)

/** Every pending request, and whether the first answer came, so none means none. */
export function useRequests(): { requests: PendingRequests; loaded: boolean } {
  const { data } = usePolled(pending)
  return { requests: data ?? NO_REQUESTS, loaded: data !== undefined }
}

/** One agent's pending requests of every kind, unscoped by the open workspace. */
export function useAgentRequests(taskId: string): { requests: PendingRequests; loaded: boolean } {
  const { requests, loaded } = useRequests()
  const mine = useMemo(() => agentRequests(requests, taskId), [requests, taskId])
  return { requests: mine, loaded }
}

/** How many requests of every kind the agent has pending. */
export function useAgentRequestCount(taskId: string): number {
  return requestCount(useRequests().requests, taskId)
}

/** How many questions the agent has open. */
export function useAgentQuestionCount(taskId: string): number {
  return useRequests().requests.questions.filter((question) => question.task_id === taskId).length
}

/** Reads the pending requests again now, as after the user answered some. */
export function refreshRequests(): void {
  pending.refresh()
}

/** A tap can arrive before the next poll. Wait for a current answer before declaring it stale. */
export const syncRequests = pending.refreshAndWait

/** Check the whole account, including requests outside the workspace currently on screen. */
export async function currentRequestTags(): Promise<ReadonlySet<string> | null> {
  if (!(await syncRequests())) {
    return null
  }
  const { data } = pending.getSnapshot()
  if (data === undefined) {
    return null
  }
  return new Set(await Promise.all(noticeItems(data).map(async (item) => decisionTag(item.key))))
}
