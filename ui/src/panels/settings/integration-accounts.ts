import type { CapabilitiesSnapshot, IntegrationStatus } from '@seti/shared'
import { apiPost, errorText } from '@/api'
import { createPolledResource } from '@/lib/polled'
import { toast } from '@/lib/toast'

/** One shared snapshot for all configured accounts. Only explicit actions force a fresh probe. */
export const statuses = createPolledResource<IntegrationStatus[]>('/mcp/integration-status', 60_000)
export const accounts = createPolledResource<CapabilitiesSnapshot>('/capabilities', 60_000)

export function refreshAccounts() {
  apiPost('/capabilities/refresh', {}).then(accounts.refresh, (e: unknown) => {
    toast.error(errorText(e))
    accounts.refresh()
  })
}
