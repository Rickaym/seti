import { plainLine } from '@seti/mod-api'
import { cleanEvent, type PresenceItem, type Provider, type ProviderResult, type Reading } from './presence.js'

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

/** One read of a source, cleaned; a failure keeps the events of the last read that worked. */
async function readOnce(provider: Provider, now: number, last: Reading | undefined): Promise<Reading> {
  const result = await provider.read(new Date(now)).catch(failed)
  return result.ok
    ? {
        items: result.events
          .slice(0, EVENTS_MAX)
          .map((event) => cleanEvent(provider.id, event))
          .filter((item): item is PresenceItem => item !== null),
        syncedAt: now,
        error: null,
      }
    : { items: last?.items ?? [], syncedAt: last?.syncedAt ?? null, error: why(result.error) }
}

/**
 * Each source's last read, kept in memory only, so nothing an event says reaches storage.
 * Requests that arrive while a source is being read share that read.
 */
export function readingsCache() {
  const kept = new Map<string, { reading: Promise<Reading>; readAt: number }>()
  return async (provider: Provider, now: number): Promise<Reading> => {
    const last = kept.get(provider.id)
    if (last !== undefined && now - last.readAt < (provider.refreshMs ?? REFRESH_MS)) {
      return last.reading
    }
    const before: Promise<Reading | undefined> = last?.reading ?? Promise.resolve(undefined)
    const reading = before.then(async (previous) => readOnce(provider, now, previous))
    kept.set(provider.id, { reading, readAt: now })
    return reading
  }
}
