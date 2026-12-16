import type { ServerModApi } from '@seti/mod-api'
import { hashOf } from './left.js'
import type { Guest, PresenceItem, Reading } from './presence.js'

const KEY = 'self'
const CANDIDATES_MAX = 12

type Storage = Pick<ServerModApi['storage'], 'get' | 'set' | 'delete'>

/**
 * Which attendee the user is: the SHA-256 of that attendee's key, never a name or address, or
 * `none` once the user said none of the names is theirs. Null before the user picked.
 */
export type SelfPick = { hash: string } | { none: true } | null

/** One name the user may pick as theirs, by the hash of its key; the name shows to the user only. */
export interface SelfCandidate {
  id: string
  name: string
  /** How many of the events read hold it, so the user's own name tends to come first. */
  events: number
}

export async function storedPick(storage: Storage): Promise<SelfPick> {
  const value = await storage.get(KEY)
  if (typeof value !== 'object' || value === null) {
    return null
  }
  const { hash, none } = value as { hash?: unknown; none?: unknown }
  if (none === true) {
    return { none: true }
  }
  return typeof hash === 'string' && /^[0-9a-f]{64}$/.test(hash) ? { hash } : null
}

export const savePick = async (storage: Storage, pick: SelfPick) =>
  pick === null ? storage.delete(KEY) : storage.set(KEY, pick)

/** The hash of each key, worked out once per key for the life of the process. */
const hashes = new Map<string, Promise<string>>()
const keyHash = async (key: string) => {
  const known = hashes.get(key) ?? hashOf(key)
  hashes.set(key, known)
  return known
}

/** The names across the events read, most frequent first, each by the hash of its key. */
export async function candidatesOf(readings: readonly Reading[]): Promise<SelfCandidate[]> {
  const seen = new Map<string, { name: string; events: number }>()
  for (const reading of readings) {
    for (const guests of reading.guests?.values() ?? []) {
      for (const key of new Set(guests.map((guest) => guest.key))) {
        const name = guests.find((guest) => guest.key === key)?.name ?? ''
        const known = seen.get(key)
        seen.set(key, { name: known?.name ?? name, events: (known?.events ?? 0) + 1 })
      }
    }
  }
  const ranked = [...seen].sort(([, a], [, b]) =>
    b.events === a.events ? a.name.localeCompare(b.name) : b.events - a.events,
  )
  return Promise.all(
    ranked.slice(0, CANDIDATES_MAX).map(async ([key, { name, events }]) => ({ id: await keyHash(key), name, events })),
  )
}

/** The guest the pick names on one event, or null for none or for two that match alike. */
async function pickedGuest(guests: readonly Guest[], hash: string): Promise<Guest | null> {
  const matches: Guest[] = []
  for (const guest of guests) {
    if ((await keyHash(guest.key)) === hash) {
      matches.push(guest)
    }
  }
  return matches.length === 1 ? (matches[0] ?? null) : null
}

/**
 * Each event with the user's own answer where the pick names exactly one of its guests: an
 * organiser counts as accepted. Without a pick, or with no single match, an event is unchanged.
 */
export async function withOwnAnswers(reading: Reading, pick: SelfPick): Promise<Reading> {
  if (pick === null || 'none' in pick) {
    return reading
  }
  const items = await Promise.all(
    reading.items.map(async (item): Promise<PresenceItem> => {
      const own = await pickedGuest(reading.guests?.get(item.id) ?? [], pick.hash)
      if (own === null) {
        return item
      }
      return { ...item, response: own.organizer ? 'accepted' : (own.response ?? item.response) }
    }),
  )
  return { ...reading, items }
}
