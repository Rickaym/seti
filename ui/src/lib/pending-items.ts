import type { ResponseSchema } from '@seti/shared'
import { errorText, readResponse } from '@/api'

/** A pending request the client could not read: its id, so a minimal card still offers it. */
export interface UnreadRequest {
  id: string
}

const field = (row: unknown, key: string): unknown =>
  typeof row === 'object' && row !== null && key in row ? (row as Record<string, unknown>)[key] : undefined

const faulted = new Set<string>()

function logFault(path: string, id: string, error: unknown): void {
  const key = `${path} ${id}`
  if (faulted.has(key)) {
    return
  }
  faulted.add(key)
  // eslint-disable-next-line no-console -- parse faults are reported to the browser console once
  console.warn(`Seti could not read pending request ${id}: ${errorText(error)}`)
}

/**
 * An agent's pending requests read one by one: one the client cannot read stays as its id, so
 * the chat shows a minimal card for it instead of losing it, and the fault is logged once.
 */
export function readPending<T extends { state: string }>(
  path: string,
  body: unknown,
  item: ResponseSchema<T>,
): { read: T[]; unread: UnreadRequest[] } {
  const read: T[] = []
  const unread: UnreadRequest[] = []
  for (const row of Array.isArray(body) ? body : []) {
    const state = field(row, 'state')
    if (state !== undefined && state !== 'pending') {
      continue
    }
    try {
      read.push(readResponse(path, item, row))
    } catch (error) {
      const id = field(row, 'id')
      if (typeof id === 'string') {
        unread.push({ id })
        logFault(path, id, error)
      }
    }
  }
  return { read, unread }
}
