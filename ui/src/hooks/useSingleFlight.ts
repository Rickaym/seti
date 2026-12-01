import { useState } from 'react'

/** Runs an action that is true when it worked and false when it failed. */
export type Attempt = () => Promise<boolean>

/**
 * Lets one action run at a time: a call made while one runs is ignored, so a second Enter, tap or
 * click cannot repeat it. The flag is set before the first await, since two key events can arrive
 * before React renders again. `onPending` hears when the action starts and settles.
 */
export function singleFlight(onPending: (pending: boolean) => void) {
  let busy = false
  return async (attempt: Attempt): Promise<boolean | null> => {
    if (busy) {
      return null
    }
    busy = true
    onPending(true)
    try {
      return await attempt()
    } finally {
      busy = false
      onPending(false)
    }
  }
}

/** One action at a time for a component, with whether it runs now; null when a call was ignored. */
export function useSingleFlight(): [boolean, ReturnType<typeof singleFlight>] {
  const [pending, setPending] = useState(false)
  const [run] = useState(() => singleFlight(setPending))
  return [pending, run]
}
