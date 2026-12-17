import { describe, expect, it, vi } from 'vitest'
import type { NowPlaying } from './listening.js'
import {
  END_PAD_MS,
  FLOOR_MS,
  PLAYING_MS,
  QUIET_MS,
  READS_PER_HOUR,
  READS_PER_MINUTE,
  type MusicRead,
} from './spotify-schedule.js'
import { listeningReader } from './spotify.js'

const SEC = 1000
const NOW = Date.parse('2026-12-15T15:00:00Z')

const song = (fields: Partial<NowPlaying> = {}): NowPlaying => ({
  kind: 'track',
  title: 'First Song',
  by: 'Someone',
  playing: true,
  progress_ms: 60 * SEC,
  duration_ms: 200 * SEC,
  key: 'track:one',
  coverUrl: 'https://i.scdn.co/image/one',
  ...fields,
})

const playing = (fields: Partial<NowPlaying> = {}): MusicRead => ({ ok: true, playing: song(fields) })

const next: MusicRead = playing({
  title: 'Second Song',
  key: 'track:two',
  progress_ms: SEC,
  coverUrl: 'https://i.scdn.co/image/two',
})

/** A reader over a scripted run of answers, with the clock the test moves. */
function scripted(answers: MusicRead[]) {
  const read = vi.fn(async () => Promise.resolve(answers.shift() ?? { ok: true as const, playing: null }))
  const image = vi.fn(async (url: string) => Promise.resolve({ type: 'image/png' as const, base64: btoa(url) }))
  return { read, image, reader: listeningReader({ read, image }) }
}

describe('following the song', () => {
  it('reads again just after a track should end, when that comes before the usual 20 seconds', async () => {
    const { read, reader } = scripted([playing({ progress_ms: 192 * SEC }), next])
    await reader.listening(NOW)
    const ends = 8 * SEC + END_PAD_MS
    expect(reader.nextIn(NOW)).toBe(ends)
    expect(await reader.listening(NOW + ends - 1)).toMatchObject({ title: 'First Song', progress_ms: 200 * SEC })
    expect(read).toHaveBeenCalledTimes(1)
    expect(await reader.listening(NOW + ends)).toMatchObject({ title: 'Second Song' })
    expect(reader.nextIn(NOW + ends)).toBe(PLAYING_MS)
  })

  it('never reads sooner than the floor, and once per item when Spotify still shows its end', async () => {
    const atEnd = playing({ progress_ms: 199_800 })
    const { read, reader } = scripted([atEnd, atEnd, atEnd])
    await reader.listening(NOW)
    expect(reader.nextIn(NOW)).toBe(FLOOR_MS)
    await reader.listening(NOW + FLOOR_MS)
    expect(read).toHaveBeenCalledTimes(2)
    expect(reader.nextIn(NOW + FLOOR_MS)).toBe(PLAYING_MS)
  })

  it('keeps the quiet pace while paused, however near the end', async () => {
    const { reader } = scripted([playing({ playing: false, progress_ms: 199 * SEC })])
    await reader.listening(NOW)
    expect(reader.nextIn(NOW)).toBe(QUIET_MS[0])
  })

  it("puts Spotify's Retry-After before the track's end", async () => {
    const limited: MusicRead = { ok: false, status: 429, answered: null, hint: null, retryMs: 90 * SEC }
    const { read, reader } = scripted([playing(), limited, next])
    await reader.listening(NOW)
    await reader.listening(NOW + PLAYING_MS)
    expect(reader.nextIn(NOW + PLAYING_MS)).toBe(90 * SEC)
    await reader.listening(NOW + PLAYING_MS + 89 * SEC)
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('reads at most five times a minute, however short the tracks', async () => {
    const shorts = Array.from({ length: 12 }, (_, i) =>
      playing({ key: `track:${String(i)}`, progress_ms: 0, duration_ms: 2 * SEC }),
    )
    const { read, reader } = scripted(shorts)
    for (let at = NOW; at < NOW + 60 * SEC; at += SEC) {
      await reader.listening(at)
    }
    expect(read).toHaveBeenCalledTimes(READS_PER_MINUTE)
    expect(reader.nextIn(NOW + 59 * SEC)).toBeGreaterThan(0)
  })

  it("stays under Seti's hourly cap through an hour of skips", async () => {
    let count = 0
    const read = vi.fn(async () => {
      count += 1
      return Promise.resolve(playing({ key: `track:${String(count)}`, progress_ms: 0, duration_ms: 2 * SEC }))
    })
    const reader = listeningReader({ read, image: async () => Promise.resolve(null) })
    for (let at = NOW; at < NOW + 3600 * SEC; at += SEC) {
      await reader.listening(at)
    }
    expect(read).toHaveBeenCalledTimes(READS_PER_HOUR)
    expect(READS_PER_HOUR).toBeLessThan(240)
  })
})

describe('the cover', () => {
  it('names each cover by an id that changes with the song, and fetches it once, when asked', async () => {
    const { image, reader } = scripted([playing({ progress_ms: 195 * SEC }), next])
    const first = (await reader.listening(NOW))?.cover ?? ''
    expect(first).toMatch(/^[a-z0-9]+-1$/)
    expect(image).not.toHaveBeenCalled()
    expect(await reader.cover(first)).toEqual({ type: 'image/png', base64: btoa('https://i.scdn.co/image/one') })
    await reader.cover(first)
    expect(image).toHaveBeenCalledTimes(1)
    const second = (await reader.listening(NOW + 10 * SEC))?.cover ?? ''
    expect(second).not.toBe(first)
    expect(await reader.cover(first)).toBeNull()
    reader.forget()
    expect(await reader.cover(second)).toBeNull()
  })

  it('has no cover when the answer names none', async () => {
    const { reader } = scripted([playing({ coverUrl: null })])
    expect((await reader.listening(NOW))?.cover).toBeNull()
  })
})
