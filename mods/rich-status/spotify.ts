import { plainLine, type ModOauthApi, type ModOauthImage } from '@seti/mod-api'
import { nowPlayingOf, type Listening, type NowPlaying } from './listening.js'
import type { SourceStatus } from './presence.js'
import { reasonOf } from './spotify-reason.js'
import { budgetAt, lastHour, waitAfter, type MusicRead } from './spotify-schedule.js'

/** Spotify's id in the mod's oauth.read grant, and the one path it reads. */
export const SPOTIFY = 'spotify'
const CURRENTLY_PLAYING = '/v1/me/player/currently-playing'

const SECOND = 1000
/** A pause this long takes the music off the card. */
export const PAUSED_HIDE_MS = 120 * SECOND
/** How long the last good read serves while Spotify fails. */
const STALE_MS = 120 * SECOND

const fieldOf = (e: unknown, name: string) =>
  typeof e === 'object' && e !== null ? (e as Record<string, unknown>)[name] : undefined

/** Reads what plays through the sign-in Seti holds; the mod never sees the token. */
function spotifyRead(oauth: ModOauthApi) {
  return async (): Promise<MusicRead> => {
    try {
      const answer = await oauth.read(SPOTIFY, CURRENTLY_PLAYING, { additional_types: 'episode' })
      return { ok: true, playing: answer.status === 204 ? null : nowPlayingOf(answer.body) }
    } catch (e) {
      const number = (name: string) => {
        const value = fieldOf(e, name)
        return typeof value === 'number' ? value : null
      }
      const hint = fieldOf(e, 'hint')
      const retry = number('retryAfterSeconds')
      return {
        ok: false,
        status: number('status'),
        answered: number('answered'),
        hint: typeof hint === 'string' ? hint : null,
        retryMs: retry === null ? null : retry * SECOND,
      }
    }
  }
}

/** A source of music: how to read what plays, and how to fetch a cover an answer pointed to. */
export interface MusicSource {
  read: () => Promise<MusicRead>
  /** The cover at a URL from an answer, or null when it cannot be had. */
  image: (url: string) => Promise<ModOauthImage | null>
  /** Made-up music under the demo switch, which starts over on `reset`. */
  demo?: boolean
  reset?: () => void
}

/** Spotify through the sign-in Seti holds; Seti checks every cover address before it fetches. */
export const spotifySource = (oauth: ModOauthApi): MusicSource => ({
  read: spotifyRead(oauth),
  image: async (url) =>
    oauth.image(SPOTIFY, url).then(
      (image) => image,
      () => null,
    ),
})

/** How a working source stands, in a fixed word or two; null before it has been read. */
function noteOf(held: Held): string | null {
  if (held.syncedAt === null) {
    return null
  }
  return held.last === null ? 'Nothing playing' : 'Playing now'
}

interface Held {
  last: NowPlaying | null
  syncedAt: number | null
  pausedSince: number | null
  quiet: number
  nextAt: number
  /** The item the next read is set for just after its end, if it is. */
  ending: string | null
  error: string | null
}

const EMPTY: Held = { last: null, syncedAt: null, pausedSince: null, quiet: 0, nextAt: 0, ending: null, error: null }

/** The held state after one read at `now`: the pause clock runs only while the same item rests. */
function afterRead(held: Held, read: MusicRead, now: number): Held {
  if (!read.ok) {
    const signedOut = read.status === 409
    const { wait, ending } = waitAfter(read, held.quiet, held.ending)
    return {
      ...held,
      last: signedOut ? null : held.last,
      syncedAt: signedOut ? null : held.syncedAt,
      error: reasonOf(read),
      nextAt: now + wait,
      ending,
    }
  }
  const next = read.playing
  const playing = next?.playing === true
  const quiet = playing ? 0 : held.quiet + 1
  const resting = next !== null && !playing
  const sameRest = resting && held.last?.key === next.key ? held.pausedSince : null
  const { wait, ending } = waitAfter(read, quiet, held.ending)
  return {
    last: next,
    syncedAt: now,
    pausedSince: resting ? (sameRest ?? now) : null,
    quiet,
    nextAt: now + wait,
    ending,
    error: null,
  }
}

/** What the card shows at `now`: nothing once paused two minutes or once the last read is stale. */
function shownAt(held: Held, now: number, cover: string | null): Listening | null {
  const { last, syncedAt, pausedSince } = held
  if (last === null || syncedAt === null || now - syncedAt > STALE_MS) {
    return null
  }
  if (!last.playing && pausedSince !== null && now - pausedSince >= PAUSED_HIDE_MS) {
    return null
  }
  const moved = last.playing ? now - syncedAt : 0
  const progress = last.duration_ms > 0 ? Math.min(last.duration_ms, last.progress_ms + moved) : last.progress_ms
  return {
    kind: last.kind,
    title: last.title,
    by: last.by,
    playing: last.playing,
    progress_ms: progress,
    duration_ms: last.duration_ms,
    cover,
  }
}

/**
 * The cover of what plays: an id per address, so the browser asks again only when it changes,
 * and the last image fetched, in memory alone. It is fetched only when a view asks for it.
 */
function coverKeeper(image: MusicSource['image']) {
  const run = Date.now().toString(36)
  let count = 0
  let current: { id: string; url: string } | null = null
  let fetched: { url: string; image: Promise<ModOauthImage | null> } | null = null
  return {
    idOf: (url: string | null): string | null => {
      if (url === null) {
        return null
      }
      if (current?.url !== url) {
        count += 1
        current = { id: `${run}-${String(count)}`, url }
      }
      return current.id
    },
    image: async (id: string): Promise<ModOauthImage | null> => {
      if (current?.id !== id) {
        return null
      }
      if (fetched?.url !== current.url) {
        fetched = { url: current.url, image: image(current.url) }
      }
      return fetched.image
    },
    forget: () => {
      current = null
      fetched = null
    },
  }
}

/**
 * What plays, read only while a view asks and no more often than the last answer allows: every
 * 20 seconds while something plays and just after a track should end, 30 seconds to two minutes
 * while nothing does, as long as Spotify's Retry-After says, and at most five times a minute and
 * 220 an hour. It lives in memory only, so no title or cover reaches storage or a log.
 */
export function listeningReader(source: MusicSource, label = 'Spotify') {
  let held: Held = EMPTY
  let reads: number[] = []
  let reading: Promise<void> | null = null
  const covers = coverKeeper(source.image)
  const dueAt = (now: number) => Math.max(held.nextAt, budgetAt(reads, now))
  const refresh = async (now: number) => {
    if (now < dueAt(now)) {
      return
    }
    if (reading === null) {
      reads = [...lastHour(reads, now), now]
    }
    reading ??= source
      .read()
      .then((answer) => {
        held = afterRead(held, answer, now)
      })
      .finally(() => {
        reading = null
      })
    await reading
  }
  return {
    listening: async (now: number): Promise<Listening | null> => {
      await refresh(now)
      return shownAt(held, now, covers.idOf(held.last?.coverUrl ?? null))
    },
    /** How long until the next read may run, so a view asks again just then. */
    nextIn: (now: number): number => Math.max(0, dueAt(now) - now),
    /** The cover the id names while it is still what plays; null otherwise. */
    cover: covers.image,
    /** Where the source stands, from the last read alone; `on` is the user's switch. */
    status: (on: boolean): SourceStatus => {
      const synced = held.syncedAt
      const failing = held.error !== null
      let state: SourceStatus['state'] = failing ? 'stale' : 'ok'
      if (!on) {
        state = 'off'
      } else if (synced === null) {
        state = failing ? 'error' : 'ok'
      }
      return {
        id: SPOTIFY,
        label,
        state,
        synced_at: synced === null ? null : new Date(synced).toISOString(),
        error: on && held.error !== null ? plainLine(held.error, 120) : null,
        note: noteOf(held),
        demo: source.demo === true,
      }
    },
    /** Forgets what it read, such as when the user turns the source off. */
    forget: () => {
      held = EMPTY
      covers.forget()
      source.reset?.()
    },
  }
}

export type ListeningReader = ReturnType<typeof listeningReader>
