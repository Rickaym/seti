import { auditedCallsSchema, type AuditedCall, type AuditedCalls, type AuditedSeen } from '@seti/shared'
import { apiPost } from '@/api'
import { usePolled } from '@/hooks/usePolled'
import { createPolledResource, type PolledResource, type PolledState } from '@/lib/polled'

const POLL_MS = 10_000

/** What one view of the list asks for: the calls marked seen too or not, and how many. */
export interface AuditedView {
  seen: boolean
  limit: number
}

const resources = new Map<string, PolledResource<AuditedCalls>>()

function resourceOf({ seen, limit }: AuditedView): PolledResource<AuditedCalls> {
  const path = `/permissions/audited?seen=${String(seen)}&limit=${String(limit)}`
  const known = resources.get(path)
  if (known !== undefined) {
    return known
  }
  const made = createPolledResource<AuditedCalls>(path, POLL_MS, { schema: auditedCallsSchema })
  resources.set(path, made)
  return made
}

const refresh = () => {
  for (const resource of resources.values()) {
    resource.refresh()
  }
}

/** The calls Audit rules let run, newest first. */
export const useAuditedCalls = (view: AuditedView): PolledState<AuditedCalls> => usePolled(resourceOf(view))

/** How many of them wait to be looked over. */
export const useAuditedCount = (): number => usePolled(resourceOf({ seen: false, limit: 1 })).data?.unseen ?? 0

/** Marks one call seen, or every one up to the newest one shown; none is deleted. */
export async function markSeen(which: { ids: string[] } | { through: string }): Promise<void> {
  await apiPost<AuditedSeen>('/permissions/audited/seen', which)
  refresh()
}

/** Turns the Audit rule behind a call back into an Ask rule. */
export async function askNextTime(id: string): Promise<void> {
  await apiPost<AuditedCall>(`/permissions/audited/${id}/ask`)
  refresh()
}
