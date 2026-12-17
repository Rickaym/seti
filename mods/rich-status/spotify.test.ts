import { describe, expect, it, vi } from 'vitest'
import { shownState } from './format.js'
import { nowPlayingOf, type Listening, type NowPlaying } from './listening.js'
import { listeningLine, playTime } from './music-format.js'
import type { Presence, PresenceItem } from './presence.js'
import { spotifyState } from './spotify-line.js'
import { PLAYING_MS, QUIET_MS, type MusicRead } from './spotify-schedule.js'
import { listeningReader, PAUSED_HIDE_MS } from './spotify.js'
import { progressAt, type Heard } from './useListening.js'

const SEC = 1000
const MIN = 60 * SEC
const NOW = Date.parse('2026-12-15T15:00:00Z')

const track = (fields: Record<string, unknown> = {}) => ({
  is_playing: true,
  progress_ms: 61_000,
  currently_playing_type: 'track',
  item: {
    id: 'abc',
    name: 'Slow\nSong',
    duration_ms: 200_000,
    artists: [{ name: 'First' }, { name: 'Second' }, { name: 'Third' }, { name: 'Fourth' }],
  },
  ...fields,
})

describe("Spotify's answer", () => {
  it('reads a track down to its title, up to three artists and its progress, each one plain line', () => {
    expect(nowPlayingOf(track())).toEqual({
      kind: 'track',
      title: 'Slow Song',
      by: 'First, Second, Third',
      playing: true,
      progress_ms: 61_000,
      duration_ms: 200_000,
      key: 'track:abc',
      coverUrl: null,
    })
  })

  it("picks the album's smallest cover at least 96 pixels wide, else its largest, or none", () => {
    const sizes = (widths: number[]) =>
      widths.map((width) => ({ url: `https://i.scdn.co/image/w${String(width)}`, width }))
    const withAlbum = (widths: number[]) => track({ item: { ...track().item, album: { images: sizes(widths) } } })
    expect(nowPlayingOf(withAlbum([640, 300, 64]))?.coverUrl).toBe('https://i.scdn.co/image/w300')
    expect(nowPlayingOf(withAlbum([64, 32]))?.coverUrl).toBe('https://i.scdn.co/image/w64')
    expect(
      nowPlayingOf(track({ item: { ...track().item, album: { images: [{ url: 7 }, 'x'] } } }))?.coverUrl,
    ).toBeNull()
    const episode = { name: 'Part two', duration_ms: 900_000, show: { name: 'The Show', images: sizes([300]) } }
    expect(nowPlayingOf(track({ currently_playing_type: 'episode', item: episode }))?.coverUrl).toBe(
      'https://i.scdn.co/image/w300',
    )
  })

  it('reads an episode by its show, and shows an ad, an unknown item or nothing as nothing', () => {
    const episode = { name: 'Part two', duration_ms: 900_000, show: { name: 'The Show' } }
    const read = nowPlayingOf(track({ currently_playing_type: 'episode', item: episode }))
    expect(read).toMatchObject({ kind: 'episode', title: 'Part two', by: 'The Show' })
    expect(listeningLine({ listening: { ...read, progress_ms: 0, cover: null } as Listening })).toBe(
      'Listening: Part two from The Show',
    )
    expect(nowPlayingOf(track({ currently_playing_type: 'ad' }))).toBeNull()
    expect(nowPlayingOf(track({ currently_playing_type: 'unknown' }))).toBeNull()
    expect(nowPlayingOf(track({ item: null }))).toBeNull()
    expect(nowPlayingOf('nothing')).toBeNull()
  })
})

/** The track above as Rich status reads it; a test that cannot read it fails here. */
function parsedTrack(): NowPlaying {
  const read = nowPlayingOf(track())
  if (read === null) {
    throw new Error('The track did not read')
  }
  return read
}

/** A reader over a scripted run of answers, with the clock the test moves. */
function scripted(answers: MusicRead[]) {
  const read = vi.fn(async () => Promise.resolve(answers.shift() ?? { ok: true as const, playing: null }))
  const image = vi.fn(async (url: string) => Promise.resolve({ type: 'image/png' as const, base64: btoa(url) }))
  return { read, image, reader: listeningReader({ read, image }) }
}

const playing = (fields: Partial<NowPlaying> = {}): MusicRead => ({
  ok: true,
  playing: { ...parsedTrack(), ...fields },
})

describe('reading Spotify', () => {
  it('reads every 20 seconds while something plays, and moves the progress on between reads', async () => {
    const { read, reader } = scripted([playing(), playing({ progress_ms: 81_000 })])
    expect(await reader.listening(NOW)).toMatchObject({ title: 'Slow Song', progress_ms: 61_000 })
    expect(await reader.listening(NOW + 10 * SEC)).toMatchObject({ progress_ms: 71_000 })
    expect(read).toHaveBeenCalledTimes(1)
    expect(await reader.listening(NOW + PLAYING_MS)).toMatchObject({ progress_ms: 81_000 })
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('backs off to two minutes while nothing plays', async () => {
    const quiet: MusicRead = { ok: true, playing: null }
    const { read, reader } = scripted([quiet, quiet, quiet, quiet])
    let at = NOW
    for (const wait of [...QUIET_MS, QUIET_MS.at(-1) ?? 0]) {
      expect(await reader.listening(at)).toBeNull()
      expect(await reader.listening(at + wait - 1)).toBeNull()
      at += wait
    }
    expect(read).toHaveBeenCalledTimes(4)
  })

  it("waits as long as Spotify's Retry-After says, and keeps the last track meanwhile", async () => {
    const { read, reader } = scripted([
      playing(),
      { ok: false, status: 429, answered: null, hint: null, retryMs: 90 * SEC },
    ])
    await reader.listening(NOW)
    expect(await reader.listening(NOW + PLAYING_MS)).toMatchObject({ title: 'Slow Song' })
    expect(reader.status(true)).toMatchObject({ state: 'stale', error: 'Spotify asked Seti to read less often' })
    await reader.listening(NOW + PLAYING_MS + 89 * SEC)
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('takes a track off once it has been paused for two minutes', async () => {
    const paused = playing({ playing: false })
    const { reader } = scripted([paused, paused, paused, paused, paused])
    expect(await reader.listening(NOW)).toMatchObject({ playing: false, progress_ms: 61_000 })
    expect(await reader.listening(NOW + 90 * SEC)).toMatchObject({ playing: false })
    expect(await reader.listening(NOW + PAUSED_HIDE_MS)).toBeNull()
  })

  it('says to connect when Seti holds no sign-in, and forgets the track it read', async () => {
    const { reader } = scripted([playing(), { ok: false, status: 409, answered: null, hint: null, retryMs: null }])
    await reader.listening(NOW)
    expect(await reader.listening(NOW + PLAYING_MS)).toBeNull()
    expect(reader.status(true)).toMatchObject({
      state: 'error',
      error: 'Not connected, or the sign-in lapsed; connect Spotify again',
    })
    expect(reader.status(false)).toMatchObject({ state: 'off', error: null })
  })
})

const meeting = (startsIn: number): PresenceItem => ({
  id: 'wispr:x',
  kind: 'meeting',
  title: 'Weekly',
  detail: null,
  started: new Date(NOW + startsIn * MIN).toISOString(),
  ends: new Date(NOW + (startsIn + 30) * MIN).toISOString(),
  people: 0,
  initials: [],
  flags: { organizer: false, recurring: false },
  response: null,
  join: null,
})

const day = (fields: Partial<Presence>): Presence => ({
  now: null,
  next: null,
  agenda: [],
  sources: [],
  ...fields,
})

describe('the card with music', () => {
  const heard: Heard = { listening: { ...parsedTrack(), cover: null }, heardAt: NOW, cover: null }

  it('shows a meeting on now and one within ten minutes before music, and music before the rest', () => {
    expect(shownState(day({ now: meeting(-5) }), heard, NOW)?.kind).toBe('meeting')
    expect(shownState(day({ next: meeting(8) }), heard, NOW)?.kind).toBe('next')
    expect(shownState(day({ next: meeting(25) }), heard, NOW)?.kind).toBe('listening')
    expect(shownState(day({ now: { ...meeting(-5), kind: 'focus' } }), heard, NOW)?.kind).toBe('listening')
    expect(shownState(day({}), null, NOW)).toBeNull()
  })

  it('moves the bar on by the browser clock while it plays, never past the end, and holds it paused', () => {
    expect(playTime(progressAt(heard, NOW + 5 * SEC))).toBe('1:06')
    expect(progressAt(heard, NOW + 10 * MIN)).toBe(200_000)
    const paused = { ...heard, listening: { ...heard.listening, playing: false } }
    expect(progressAt(paused, NOW + MIN)).toBe(61_000)
    expect(listeningLine(paused)).toBe('Paused: Slow Song by First, Second, Third')
  })
})

describe("Spotify's row in Settings", () => {
  const source = { id: 'spotify', label: 'Spotify', state: 'ok' as const, synced_at: null, error: null, demo: false }
  const status = {
    mod: 'rich-status',
    provider: 'spotify',
    label: 'Spotify',
    client_id_set: true,
    connected: false,
    grant_changed: false,
    asks: 'Spotify (scopes user-read-currently-playing)',
    redirect_uri: null,
  }

  it('words its state as MCP servers do, and says why a changed grant needs a new sign-in', () => {
    const synced = 'Last synced 3:00 PM'
    expect(spotifyState(source, null, synced)).toEqual({ status: 'pending', line: 'Loading...', error: null })
    expect(spotifyState(source, { ...status, client_id_set: false }, synced)).toEqual({
      status: 'needs-auth',
      line: null,
      error: null,
    })
    expect(spotifyState(source, status, synced).status).toBe('needs-auth')
    expect(spotifyState(source, { ...status, grant_changed: true }, synced).line).toBe(
      'Rich status now asks for different Spotify access; connect again to allow it',
    )
    const connected = { ...status, connected: true }
    expect(spotifyState(source, connected, synced)).toEqual({ status: 'connected', line: synced, error: null })
    expect(spotifyState({ ...source, note: 'Nothing playing' }, connected, synced).line).toBe('Nothing playing')
    expect(spotifyState({ ...source, error: 'Spotify could not be read' }, connected, synced)).toEqual({
      status: 'failed',
      line: synced,
      error: 'Spotify could not be read',
    })
    expect(spotifyState({ ...source, state: 'off' }, connected, synced)).toEqual({
      status: 'disabled',
      line: 'Connected',
      error: null,
    })
  })
})
