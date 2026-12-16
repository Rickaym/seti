import { plainLine } from '@seti/mod-api'
import {
  cleanEvent,
  STALE_MS,
  type PresenceItem,
  type Provider,
  type ProviderResult,
  type Reading,
} from './presence.js'

/** How long one read of a source serves before the next request reads it again, by default. */
export const REFRESH_MS = 60_000
const EVENTS_MAX = 200

const NO_ANSWER = 'The source did not answer'

const failed = (e: unknown): ProviderResult => ({ ok: false, error: e instanceof Error ? e.message : NO_ANSWER })

/** A failure as one plain line, never empty. */
function why(error: string): string {
  const line = plainLine(error, 120)
  return line === '' ? NO_ANSWER : line
}

/** The events of the last read that worked, until they are older than the staleness window. */
const kept = (last: Reading | undefined, now: number): readonly PresenceItem[] =>
  last !== undefined && last.syncedAt !== null && now - last.syncedAt <= STALE_MS ? last.items : []

/** Events of the last read under way at `now` that a read of upcoming events alone left out. */
function underWay(last: Reading | undefined, now: number, fresh: readonly PresenceItem[]): PresenceItem[] {
  const ids = new Set(fresh.map((item) => item.id))
  return (last?.items ?? []).filter(
    (item) => !ids.has(item.id) && Date.parse(item.started) <= now && now < Date.parse(item.ends),
  )
}

/**
 * One read of a source, cleaned. A failure keeps the last events that worked until they expire,
 * and a read of upcoming events alone keeps a meeting read earlier through its scheduled end.
 */
async function readOnce(provider: Provider, now: number, last: Reading | undefined): Promise<Reading> {
  const result = await provider.read(new Date(now)).catch(failed)
  if (!result.ok) {
    const items = kept(last, now)
    const ids = new Set(items.map((item) => item.id))
    const guests = new Map([...(last?.guests ?? [])].filter(([id]) => ids.has(id)))
    return { items, syncedAt: last?.syncedAt ?? null, error: why(result.error), guests }
  }
  const events = result.events.slice(0, EVENTS_MAX)
  const guests = new Map(last?.guests ?? [])
  const fresh = events.flatMap((event) => {
    const item = cleanEvent(provider.id, event)
    if (item !== null && event.guests !== undefined) {
      guests.set(item.id, event.guests)
    }
    return item === null ? [] : [item]
  })
  const carried = result.upcomingOnly === true ? underWay(last, now, fresh) : []
  const items = [...fresh, ...carried]
  const ids = new Set(items.map((item) => item.id))
  return { items, syncedAt: now, error: null, guests: new Map([...guests].filter(([id]) => ids.has(id))) }
}

/**
 * Each source's last read, kept in memory only, so nothing an event says reaches storage.
 * Requests that arrive while a source is being read share that read.
 */
export function readingsCache() {
  const reads = new Map<Provider, { reading: Promise<Reading>; readAt: number }>()
  return async (provider: Provider, now: number): Promise<Reading> => {
    const last = reads.get(provider)
    if (last !== undefined && now - last.readAt < (provider.refreshMs ?? REFRESH_MS)) {
      return last.reading
    }
    const before: Promise<Reading | undefined> = last?.reading ?? Promise.resolve(undefined)
    const reading = before.then(async (previous) => readOnce(provider, now, previous))
    reads.set(provider, { reading, readAt: now })
    return reading
  }
}
