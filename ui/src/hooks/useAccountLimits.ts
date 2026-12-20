import { accountLimitsSchema, type AccountLimits } from '@seti/shared'
import { apiPost } from '@/api'
import { usePolled } from '@/hooks/usePolled'
import { createPolledResource } from '@/lib/polled'

const limitsResource = createPolledResource('/account/limits', 60_000, { schema: accountLimitsSchema })

/** Every account agents sign in with and its limits, as Seti last read them. */
export const useAccountLimits = () => usePolled(limitsResource)

/** Asks Seti to read the limits again, then refreshes every subscriber. */
export async function refreshAccountLimits(): Promise<AccountLimits> {
  const limits = await apiPost<AccountLimits>('/account/limits/refresh', {})
  limitsResource.refresh()
  return limits
}

export function reloadAccountLimits(): void {
  limitsResource.refresh()
}
