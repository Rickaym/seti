import type { AwayHours, AwayInput, AwayMode, AwayState } from '@seti/shared'
import { useState } from 'react'
import { apiPut, errorText } from '@/api'
import { usePolled } from '@/hooks/usePolled'
import { createPolledResource } from '@/lib/polled'
import { toast } from '@/lib/toast'

const awayResource = createPolledResource<AwayState>('/notifications/away', 30_000)

/** Whether the user is away, until when, the words agents read, and the last time away. */
export function useAway(): AwayState | undefined {
  return usePolled(awayResource).data
}

/** Turns Away on or off, or sets its words, and refreshes every view of it. */
export async function changeAway(input: AwayInput): Promise<AwayState> {
  const state = await apiPut<AwayState>('/notifications/away', input)
  awayResource.refresh()
  return state
}

/** The end time as a clock time, or null when Away lasts until the user turns it off. */
export const untilLabel = (until: string | null): string | null =>
  until === null ? null : new Date(until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

/** Turns Away on (for `hours`, or until turned off) or off; a failure stays until dismissed. */
export function useAwayToggle(): { busy: boolean; toggle: (on: boolean, hours?: AwayHours | null) => Promise<void> } {
  const [busy, setBusy] = useState(false)
  const toggle = async (on: boolean, hours: AwayHours | null = null) => {
    setBusy(true)
    try {
      await changeAway(on ? { on, hours } : { on })
    } catch (e) {
      toast.error(errorText(e), { duration: Infinity })
    } finally {
      setBusy(false)
    }
  }
  return { busy, toggle }
}

/** Picks Hold or Flow; a failure stays until dismissed. */
export async function pickAwayMode(mode: AwayMode): Promise<void> {
  try {
    await changeAway({ mode })
  } catch (e) {
    toast.error(errorText(e), { duration: Infinity })
  }
}
