import { isRecord, plainLine } from '@seti/mod-api'

/** What plays now, as the card shows it; every text in it is Spotify's, cleaned to one line. */
export interface Listening {
  kind: 'track' | 'episode'
  title: string
  /** A track's artists, or an episode's show. */
  by: string
  playing: boolean
  /** How far in it was when Seti answered. */
  progress_ms: number
  duration_ms: number
  /** Which cover the cover route serves now, or null for none; never the cover's address. */
  cover: string | null
}

/** One answer of Spotify's currently-playing endpoint, read down to what the card shows. */
export interface NowPlaying extends Omit<Listening, 'cover'> {
  /** Which item it is, to tell a pause from a change of track; kept in memory only. */
  key: string
  /** Where Spotify says its cover is, unchecked until Seti fetches it; kept in memory only. */
  coverUrl: string | null
}

/** The narrowest cover the card draws sharply at twice its size. */
const COVER_MIN_PX = 96

const text = (value: unknown, max: number) => (typeof value === 'string' ? plainLine(value, max) : '')

const count = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0)

function artistsOf(item: Record<string, unknown>): string {
  const artists = Array.isArray(item.artists) ? item.artists : []
  return artists
    .map((artist) => (isRecord(artist) ? text(artist.name, 60) : ''))
    .filter((name) => name !== '')
    .slice(0, 3)
    .join(', ')
}

const showOf = (item: Record<string, unknown>) => (isRecord(item.show) ? text(item.show.name, 80) : '')

/** A track's album images, or an episode's own, else its show's. */
function imagesOf(item: Record<string, unknown>, type: 'track' | 'episode'): unknown {
  if (type === 'track') {
    return isRecord(item.album) ? item.album.images : undefined
  }
  return item.images ?? (isRecord(item.show) ? item.show.images : undefined)
}

/** The smallest cover at least 96 pixels wide, else the largest; Seti checks its address. */
function coverOf(item: Record<string, unknown>, type: 'track' | 'episode'): string | null {
  const images = imagesOf(item, type)
  const sized = (Array.isArray(images) ? images : []).flatMap((image) =>
    isRecord(image) && typeof image.url === 'string' && image.url.length <= 300
      ? [{ url: image.url, width: count(image.width) }]
      : [],
  )
  const fits = sized.filter((image) => image.width >= COVER_MIN_PX).sort((a, b) => a.width - b.width)
  const largest = [...sized].sort((a, b) => b.width - a.width)
  return (fits[0] ?? largest[0])?.url ?? null
}

/**
 * The track or episode in an answer, or null for nothing, an ad or anything else: an ad shows as
 * nothing playing, since its texts are a stranger's and say nothing about the user.
 */
export function nowPlayingOf(body: unknown): NowPlaying | null {
  if (!isRecord(body) || !isRecord(body.item)) {
    return null
  }
  const type = body.currently_playing_type
  if (type !== 'track' && type !== 'episode') {
    return null
  }
  const { item } = body
  const title = text(item.name, 80)
  if (title === '') {
    return null
  }
  const by = type === 'track' ? artistsOf(item) : showOf(item)
  const duration = count(item.duration_ms)
  return {
    kind: type,
    title,
    by,
    playing: body.is_playing === true,
    progress_ms: Math.min(count(body.progress_ms), duration),
    duration_ms: duration,
    key: typeof item.id === 'string' ? `${type}:${item.id}` : `${type}:${title}/${by}`,
    coverUrl: coverOf(item, type),
  }
}
