import type { ServerModApi } from '@seti/mod-api'
import type { PresenceItem } from './presence.js'

const KEY = 'left'
const MARKS_MAX = 50

/** A meeting the user left: the hash of its id and when it ends, never its title. */
interface LeftMark {
  hash: string
  until: string
}

type Storage = Pick<ServerModApi['storage'], 'get' | 'set'>

/** The SHA-256 of an event's id in hex, which is all storage keeps of it. */
export async function hashOf(id: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(id))
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

const isMark = (value: unknown): value is LeftMark =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as LeftMark).hash === 'string' &&
  typeof (value as LeftMark).until === 'string'

/** The marks that have not ended by `now`. */
async function liveMarks(storage: Storage, now: number): Promise<LeftMark[]> {
  const stored = await storage.get(KEY)
  return (Array.isArray(stored) ? stored : []).filter(isMark).filter((mark) => Date.parse(mark.until) > now)
}

/** The ids among `items` the user left and that have not ended yet. */
export async function leftIds(storage: Storage, items: readonly PresenceItem[], now: number): Promise<Set<string>> {
  const marks = new Set((await liveMarks(storage, now)).map((mark) => mark.hash))
  if (marks.size === 0) {
    return new Set()
  }
  const hashed = await Promise.all(items.map(async (item) => ({ id: item.id, hash: await hashOf(item.id) })))
  return new Set(hashed.filter(({ hash }) => marks.has(hash)).map(({ id }) => id))
}

/** Hides an event from the status until it ends, dropping marks that already ended. */
export async function markLeft(storage: Storage, item: PresenceItem, now: number): Promise<void> {
  const marks = await liveMarks(storage, now)
  const hash = await hashOf(item.id)
  const kept = marks.filter((mark) => mark.hash !== hash).slice(-(MARKS_MAX - 1))
  await storage.set(KEY, [...kept, { hash, until: item.ends }])
}
