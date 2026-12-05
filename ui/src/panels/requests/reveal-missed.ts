import { anyMissed } from '@/hooks/useRequestAcks'
import { navigate } from '@/lib/route'

let reveal = false

/** Opens Requests scrolled to what Seti answered for the user. */
export function openMissed(): void {
  reveal = true
  navigate('requests')
}

/** Whether the section should scroll into view as it shows; true once per openMissed. */
export function takeReveal(): boolean {
  const was = reveal
  reveal = false
  return was
}

/** Opens Requests at Missed when a row waits, as on the user's return from Away. */
export async function showMissed(): Promise<void> {
  if (await anyMissed().catch(() => false)) {
    openMissed()
  }
}
