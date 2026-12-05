import { NO_ACKS, type AcknowledgeInput, type AcknowledgeResult, type RequestAcks } from '@seti/shared'
import { useMemo } from 'react'
import { apiGet, apiPost } from '@/api'
import { usePolled } from '@/hooks/usePolled'
import { useScope } from '@/hooks/useScope'
import { createPolledResource } from '@/lib/polled'

const acks = createPolledResource<RequestAcks>('/requests/acks', 15_000)

/** The requests Seti answered for the user in the open workspace, waiting to be acknowledged. */
export function useRequestAcks(): RequestAcks {
  const data = usePolled(acks).data ?? NO_ACKS
  const { hearsTask } = useScope()
  return useMemo(
    () => ({ acks: data.acks.filter((ack) => hearsTask(ack.task_id)), more: data.more }),
    [data, hearsTask],
  )
}

/** Acknowledges rows; it allows nothing. */
export async function acknowledge(input: AcknowledgeInput): Promise<AcknowledgeResult> {
  const result = await apiPost<AcknowledgeResult>('/requests/acks/acknowledge', input)
  acks.refresh()
  return result
}

/** Tells the row's agent it may ask again, and acknowledges the row. */
export async function retry(id: string): Promise<AcknowledgeResult> {
  const result = await apiPost<AcknowledgeResult>(`/requests/acks/${id}/retry`)
  acks.refresh()
  return result
}

/** Whether any row waits now, read fresh rather than from the last poll. */
export async function anyMissed(): Promise<boolean> {
  const fresh = await apiGet<RequestAcks>('/requests/acks')
  acks.refresh()
  return fresh.acks.length > 0
}
