import type { ResponseSchema } from '@seti/shared'
import { useCallback, useEffect, useState } from 'react'
import { apiGet } from '@/api'
import { readPending, type UnreadRequest } from '@/lib/pending-items'

interface PendingCards<T> {
  pending: readonly T[]
  /** Pending requests the client could not read, which still get a minimal card. */
  unread: readonly UnreadRequest[]
  /** Takes an answered request off at once, before the next read. */
  drop: (id: string) => void
}

/**
 * An agent's pending requests of one kind, read while it is blocked and again each time its
 * reason line or requests change; nothing is read while its reason line is empty.
 */
export function usePendingCards<T extends { id: string; state: string }>(
  path: string,
  item: ResponseSchema<T>,
  blocked: string | null,
  version: number,
): PendingCards<T> {
  const [pending, setPending] = useState<readonly T[]>([])
  const [unread, setUnread] = useState<readonly UnreadRequest[]>([])

  useEffect(() => {
    if (blocked === null) {
      return undefined
    }
    const controller = new AbortController()
    apiGet<unknown>(path, controller.signal)
      .then((body) => {
        const { read, unread: faulted } = readPending(path, body, item)
        setPending(read)
        setUnread(faulted)
      })
      .catch(() => undefined)
    return () => {
      controller.abort()
    }
  }, [path, item, blocked, version])

  const drop = useCallback((id: string) => {
    setPending((prev) => prev.filter((other) => other.id !== id))
    setUnread((prev) => prev.filter((other) => other.id !== id))
  }, [])
  const shown = blocked !== null
  return { pending: shown ? pending : [], unread: shown ? unread : [], drop }
}
