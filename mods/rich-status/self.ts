import { plainLine, type ServerModApi } from '@seti/mod-api'
import { hashOf } from './left.js'
import type { Answer, Guest, PresenceItem, Reading } from './presence.js'

const KEY = 'self'
const CANDIDATES_MAX = 12
const NAME_MAX = 80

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

/** Hashes keys for one pass over one reading; the memo goes with it, so no address outlives it. */
function hasher(): (key: string) => Promise<string> {
  const memo = new Map<string, Promise<string>>()
  return async (key) => {
    const known = memo.get(key) ?? hashOf(key)
    memo.set(key, known)
    return known
  }
}

/** An address cut to tell people apart: its name part and as little of its domain as needed. */
function shortAddress(address: string, level: number): string {
  const [local = '', domain = ''] = address.split('@')
  const shown = [`${domain.slice(0, 1)}...`, `${domain.split('.')[0] ?? ''}...`, domain][level] ?? domain
  return `${local}@${shown}`
}

/** The names to show, cleaned; an address only as short as still tells two people apart. */
function shownNames(keys: readonly { key: string; name: string | null }[]): Map<string, string> {
  const shown = new Map<string, string>()
  const addresses = keys.filter(({ name }) => name === null).map(({ key }) => key.replace(/^email:/, ''))
  const level = [0, 1, 2].find((at) => new Set(addresses.map((one) => shortAddress(one, at))).size === addresses.length)
  for (const { key, name } of keys) {
    const text = name ?? shortAddress(key.replace(/^email:/, ''), level ?? 2)
    const clean = plainLine(text, NAME_MAX)
    if (clean !== '') {
      shown.set(key, clean)
    }
  }
  return shown
}

/** The names across the events read, most frequent first, each by the hash of its key. */
export async function candidatesOf(readings: readonly Reading[]): Promise<SelfCandidate[]> {
  const seen = new Map<string, { name: string | null; events: number }>()
  for (const reading of readings) {
    for (const guests of reading.guests?.values() ?? []) {
      for (const key of new Set(guests.map((guest) => guest.key))) {
        const name = guests.find((guest) => guest.key === key)?.name ?? null
        const known = seen.get(key)
        seen.set(key, { name: known?.name ?? name, events: (known?.events ?? 0) + 1 })
      }
    }
  }
  const names = shownNames([...seen].map(([key, { name }]) => ({ key, name })))
  const ranked = [...seen]
    .flatMap(([key, { events }]) => {
      const name = names.get(key)
      return name === undefined ? [] : [{ key, name, events }]
    })
    .sort((a, b) => (b.events === a.events ? a.name.localeCompare(b.name) : b.events - a.events))
  const hash = hasher()
  return Promise.all(
    ranked.slice(0, CANDIDATES_MAX).map(async ({ key, name, events }) => ({ id: await hash(key), name, events })),
  )
}

/**
 * The picked attendee's answer on one event: theirs where exactly one guest matches, unknown
 * where several do, so the card does not guess; null where none does.
 */
async function pickedAnswer(
  guests: readonly Guest[],
  hash: string,
  hashKey: (key: string) => Promise<string>,
): Promise<Answer | null> {
  const matches: Guest[] = []
  for (const guest of guests) {
    if ((await hashKey(guest.key)) === hash) {
      matches.push(guest)
    }
  }
  const [only] = matches
  if (matches.length > 1) {
    return 'needs_action'
  }
  if (only === undefined) {
    return null
  }
  return only.organizer ? 'accepted' : only.response
}

/**
 * Each event with the picked attendee's answer, only where the source gave none of its own and
 * the user does not organise it: the calendar's own mark always wins over the pick.
 */
export async function withOwnAnswers(reading: Reading, pick: SelfPick): Promise<Reading> {
  if (pick === null || 'none' in pick) {
    return reading
  }
  const hashKey = hasher()
  const items = await Promise.all(
    reading.items.map(async (item): Promise<PresenceItem> => {
      if (item.response !== null || item.flags.organizer) {
        return item
      }
      const own = await pickedAnswer(reading.guests?.get(item.id) ?? [], pick.hash, hashKey)
      return own === null ? item : { ...item, response: own }
    }),
  )
  return { ...reading, items }
}
