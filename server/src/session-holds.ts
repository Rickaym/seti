type Close = () => void

/** Long-lived connections each browser session opened: terminal sockets and event streams. */
const holds = new Map<string, Set<Close>>()

/**
 * Ties a long-lived connection to the browser session that opened it, so ending that session
 * closes it. Returns what the connection calls once it ends by itself.
 */
export function holdForSession(sessionId: string | null, close: Close): () => void {
  if (sessionId === null) {
    return () => undefined
  }
  const open = holds.get(sessionId) ?? new Set<Close>()
  open.add(close)
  holds.set(sessionId, open)
  return () => {
    open.delete(close)
    if (open.size === 0 && holds.get(sessionId) === open) {
      holds.delete(sessionId)
    }
  }
}

/** Closes every connection the ended sessions still hold open. */
export function closeSessionHolds(sessionIds: Iterable<string>): void {
  for (const id of sessionIds) {
    const open = holds.get(id)
    holds.delete(id)
    for (const close of open ?? []) {
      close()
    }
  }
}
