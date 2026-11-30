/** How long a notification stays still on screen before its answer buttons act. */
export const ARM_MS = 700

/**
 * A gate that opens once its notification has stood still for `ARM_MS`, so a notification that
 * appears or slides under a click in progress never answers it. `shift` restarts the wait.
 */
export interface Arming {
  shift: () => void
  armed: () => boolean
  /** Runs `act` only while armed; a click or key press before then does nothing. */
  guard: (act: () => void) => () => void
}

export function createArming(now: () => number = Date.now): Arming {
  let since = now()
  const armed = () => now() - since >= ARM_MS
  return {
    shift: () => {
      since = now()
    },
    armed,
    guard: (act) => () => {
      if (armed()) {
        act()
      }
    },
  }
}
