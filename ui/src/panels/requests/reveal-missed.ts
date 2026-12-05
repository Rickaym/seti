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
