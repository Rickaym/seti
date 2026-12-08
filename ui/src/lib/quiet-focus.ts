import type { FocusEvent } from 'react'

/** Focus to leave closed: one the keyboard did not move, or one a closing popover handed back. */
export function quietFocus({ relatedTarget, currentTarget }: FocusEvent): boolean {
  if (!(currentTarget instanceof Element && currentTarget.matches(':focus-visible'))) {
    return true
  }
  return !(relatedTarget instanceof Node && relatedTarget.isConnected) || relatedTarget.contains(currentTarget)
}
