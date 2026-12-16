import { plainLine, type ModOauthApi } from '@seti/mod-api'
import { nowPlayingOf, type Listening, type NowPlaying } from './listening.js'
import type { SourceStatus } from './presence.js'
import { reasonOf, type ReadFailure } from './spotify-reason.js'

/** Spotify's id in the mod's oauth.read grant, and the one path it reads. */
export const SPOTIFY = 'spotify'
const CURRENTLY_PLAYING = '/v1/me/player/currently-playing'

const SECOND = 1000
/** How often Spotify is read while something plays. */
export const PLAYING_MS = 20 * SECOND
/** How often while nothing plays: slower after each quiet read, down to every two minutes. */
export const QUIET_MS: readonly number[] = [30 * SECOND, 60 * SECOND, 120 * SECOND]
/** A pause this long takes the music off the card. */
export const PAUSED_HIDE_MS = 120 * SECOND
/** How long the last good read serves while Spotify fails. */
const STALE_MS = 120 * SECOND
const FAILED_WAIT_MS = 60 * SECOND
const SIGNED_OUT_WAIT_MS = 15 * SECOND

/** One read of a source of music: what plays, or nothing, or a status and how long to wait. */
export type MusicRead = { ok: true; playing: NowPlaying | null } | ({ ok: false; retryMs: number | null } & ReadFailure)

const fieldOf = (e: unknown, name: string) =>
  typeof e === 'object' && e !== null ? (e as Record<string, unknown>)[name] : undefined

/** Reads what plays through the sign-in Seti holds; the mod never sees the token. */
export function spotifyRead(oauth: ModOauthApi) {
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
  error: string | null
}

function waitAfter(read: MusicRead, quiet: number): number {
  if (read.ok) {
    return read.playing?.playing === true ? PLAYING_MS : (QUIET_MS[Math.min(quiet, QUIET_MS.length) - 1] ?? PLAYING_MS)
  }
  if (read.retryMs !== null) {
    return read.retryMs
  }
  return read.status === 409 ? SIGNED_OUT_WAIT_MS : FAILED_WAIT_MS
}

/** The held state after one read at `now`: the pause clock runs only while the same item rests. */
function afterRead(held: Held, read: MusicRead, now: number): Held {
  if (!read.ok) {
    const signedOut = read.status === 409
    return {
      ...held,
      last: signedOut ? null : held.last,
      syncedAt: signedOut ? null : held.syncedAt,
      error: reasonOf(read),
      nextAt: now + waitAfter(read, held.quiet),
    }
  }
  const next = read.playing
  const playing = next?.playing === true
  const quiet = playing ? 0 : held.quiet + 1
  const resting = next !== null && !playing
  const sameRest = resting && held.last?.key === next.key ? held.pausedSince : null
  return {
    last: next,
    syncedAt: now,
    pausedSince: resting ? (sameRest ?? now) : null,
    quiet,
    nextAt: now + waitAfter(read, quiet),
    error: null,
  }
}

/** What the card shows at `now`: nothing once paused two minutes or once the last read is stale. */
function shownAt(held: Held, now: number): Listening | null {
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
  }
}

/**
 * What plays, read only while a view asks and no more often than the last answer allows: every
 * 20 seconds while something plays, 30 seconds to two minutes while nothing does, and as long as
 * Spotify's Retry-After says. It lives in memory only, so no title reaches storage or a log.
 */
export function listeningReader(read: () => Promise<MusicRead>, label = 'Spotify', demo = false) {
  let held: Held = { last: null, syncedAt: null, pausedSince: null, quiet: 0, nextAt: 0, error: null }
  let reading: Promise<void> | null = null
  const refresh = async (now: number) => {
    if (now < held.nextAt) {
      return
    }
    reading ??= read()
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
      return shownAt(held, now)
    },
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
        demo,
      }
    },
    /** Forgets what it read, such as when the user turns the source off. */
    forget: () => {
      held = { last: null, syncedAt: null, pausedSince: null, quiet: 0, nextAt: 0, error: null }
    },
  }
}

export type ListeningReader = ReturnType<typeof listeningReader>
