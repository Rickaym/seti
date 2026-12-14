/** The most output a view out of sight holds before it writes the lot to xterm anyway. */
const HOLD_MAX_BYTES = 4 * 1024 * 1024

/**
 * Output that reaches a kept terminal while it is out of sight. xterm redraws every row of a view
 * on each scroll, hidden or not, so the view holds the bytes and writes them once it shows again.
 */
export interface OutputHold {
  /** Takes a chunk and returns what to write now: nothing while held, else the backlog first. */
  take: (chunk: Uint8Array, hidden: boolean) => Uint8Array[]
  /** Everything held, in order, leaving the hold empty. */
  release: () => Uint8Array[]
  /** Drops what is held, as a reset screen no longer needs it. */
  clear: () => void
}

export function outputHold(max = HOLD_MAX_BYTES): OutputHold {
  let held: Uint8Array[] = []
  let bytes = 0
  const release = () => {
    const out = held
    held = []
    bytes = 0
    return out
  }
  return {
    take: (chunk, hidden) => {
      if (!hidden) {
        return [...release(), chunk]
      }
      held.push(chunk)
      bytes += chunk.byteLength
      return bytes > max ? release() : []
    },
    release,
    clear: () => {
      held = []
      bytes = 0
    },
  }
}
