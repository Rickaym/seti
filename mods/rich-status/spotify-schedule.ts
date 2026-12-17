import type { NowPlaying } from './listening.js'
import type { ReadFailure } from './spotify-reason.js'

/** One read of a source of music: what plays, or nothing, or a status and how long to wait. */
export type MusicRead = { ok: true; playing: NowPlaying | null } | ({ ok: false; retryMs: number | null } & ReadFailure)

const SECOND = 1000
const MINUTE = 60 * SECOND
/** How often Spotify is read while something plays. */
export const PLAYING_MS = 20 * SECOND
/** How often while nothing plays: slower after each quiet read, down to every two minutes. */
export const QUIET_MS: readonly number[] = [30 * SECOND, 60 * SECOND, 120 * SECOND]
/** The soonest Seti reads again after a read, however soon the track ends. */
export const FLOOR_MS = 5 * SECOND
/** How long after a track should end Seti reads, so Spotify has moved on to the next one. */
export const END_PAD_MS = 1500
/** Reads in any minute: one under the six Seti allows a sign-in, so a run of skips never trips it. */
export const READS_PER_MINUTE = 5
const FAILED_WAIT_MS = 60 * SECOND
const SIGNED_OUT_WAIT_MS = 15 * SECOND

/** When to read next, and the item whose end that read is for, if it is one. */
export interface NextRead {
  wait: number
  /** The item a read was set for just after its end; it gets one such read until it moves on. */
  ending: string | null
}

/**
 * While a track plays: just after it should end when that is sooner than the usual 20 seconds,
 * once per item, so a track Spotify still shows at its end falls back to the usual pace.
 */
function playingWait(next: NowPlaying, ending: string | null): NextRead {
  const toEnd = next.duration_ms > 0 ? next.duration_ms - next.progress_ms + END_PAD_MS : PLAYING_MS
  if (toEnd >= PLAYING_MS) {
    return { wait: PLAYING_MS, ending: null }
  }
  if (ending === next.key) {
    return { wait: PLAYING_MS, ending }
  }
  return { wait: Math.max(FLOOR_MS, toEnd), ending: next.key }
}

/** How long to wait after a read: Retry-After first, then the track's end, then the quiet pace. */
export function waitAfter(read: MusicRead, quiet: number, ending: string | null): NextRead {
  if (!read.ok) {
    if (read.retryMs !== null) {
      return { wait: read.retryMs, ending }
    }
    return { wait: read.status === 409 ? SIGNED_OUT_WAIT_MS : FAILED_WAIT_MS, ending }
  }
  if (read.playing?.playing === true) {
    return playingWait(read.playing, ending)
  }
  return { wait: QUIET_MS[Math.min(quiet, QUIET_MS.length) - 1] ?? PLAYING_MS, ending: null }
}

/** The reads of the last minute at `now`, oldest first. */
export const lastMinute = (reads: readonly number[], now: number) => reads.filter((at) => at > now - MINUTE)

/** The soonest a read fits in the minute's budget, given the reads of the last minute. */
export function budgetAt(reads: readonly number[], now: number): number {
  const recent = lastMinute(reads, now)
  const oldest = recent.at(-READS_PER_MINUTE)
  return recent.length >= READS_PER_MINUTE && oldest !== undefined ? oldest + MINUTE : now
}
