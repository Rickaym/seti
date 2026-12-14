import { plainLine } from '@seti/mod-api'
import { cleanEvent, type PresenceItem, type Provider, type ProviderResult, type Reading } from './presence.js'

/** How long one read of a source serves before the next request reads it again. */
export const REFRESH_MS = 60_000
const EVENTS_MAX = 200

const NO_ANSWER = 'The source did not answer'

const failed = (e: unknown): ProviderResult => ({ ok: false, error: e instanceof Error ? e.message : NO_ANSWER })

/** A failure as one plain line, never empty. */
function why(error: string): string {
  const line = plainLine(error, 120)
  return line === '' ? NO_ANSWER : line
}

/**
 * Each source's last read, kept in memory only, so nothing an event says reaches storage. A read
 * that fails keeps the events of the last one that worked, which the source's state marks stale.
 */
export function readingsCache() {
  const kept = new Map<string, { reading: Reading; readAt: number }>()
  return async (provider: Provider, now: number): Promise<Reading> => {
    const last = kept.get(provider.id)
    if (last !== undefined && now - last.readAt < REFRESH_MS) {
      return last.reading
    }
    const result = await provider.read(new Date(now)).catch(failed)
    const reading: Reading = result.ok
      ? {
          items: result.events
            .slice(0, EVENTS_MAX)
            .map((event) => cleanEvent(provider.id, event))
            .filter((item): item is PresenceItem => item !== null),
          syncedAt: now,
          error: null,
        }
      : {
          items: last?.reading.items ?? [],
          syncedAt: last?.reading.syncedAt ?? null,
          error: why(result.error),
        }
    kept.set(provider.id, { reading, readAt: now })
    return reading
  }
}
