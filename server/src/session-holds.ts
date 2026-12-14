type Close = () => void

/** Long-lived connections each browser session opened: terminal sockets and event streams. */
const holds = new Map<string, Set<Close>>()
/** Sessions ended lately, newest last, so a connection that registers after its end still closes. */
const ended = new Set<string>()
const ENDED_MAX = 1000

/**
 * Ties a long-lived connection to the browser session that opened it, so ending that session
 * closes it; one whose session ended before it registered closes on the next microtask, after the
 * caller set up its own cleanup. Returns what the connection calls once it ends by itself.
 */
export function holdForSession(sessionId: string | null, close: Close): () => void {
  if (sessionId === null) {
    return () => undefined
  }
  if (ended.has(sessionId)) {
    queueMicrotask(close)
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

function remember(id: string): void {
  ended.delete(id)
  ended.add(id)
  if (ended.size > ENDED_MAX) {
    const oldest = ended.values().next()
    if (oldest.done !== true) {
      ended.delete(oldest.value)
    }
  }
}

/** Closes every connection the ended sessions still hold open; a later one closes on its own. */
export function closeSessionHolds(sessionIds: Iterable<string>): void {
  for (const id of sessionIds) {
    remember(id)
    const open = holds.get(id)
    holds.delete(id)
    for (const close of open ?? []) {
      close()
    }
  }
}
