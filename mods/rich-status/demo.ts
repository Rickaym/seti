import type { CalendarEvent, Provider } from './presence.js'
import type { MusicRead } from './spotify.js'

const MIN = 60_000

/**
 * A made-up day around `now`, the same at every read within a minute: a meeting with five people
 * that ends in 12 minutes, the next one right after it, two later events and a focus block.
 */
export function demoDay(now: Date): CalendarEvent[] {
  const minute = Math.floor(now.getTime() / MIN) * MIN
  const at = (minutes: number) => new Date(minute + minutes * MIN).toISOString()
  const event = (fields: Partial<CalendarEvent> & Pick<CalendarEvent, 'id' | 'title' | 'start' | 'end'>) => ({
    kind: 'meeting' as const,
    location: null,
    attendees: [],
    organizer: false,
    recurring: false,
    join: null,
    ...fields,
  })
  return [
    event({
      id: 'weekly',
      title: 'Platform weekly',
      start: at(-18),
      end: at(12),
      attendees: ['A K', 'B L', 'C M', 'D N', 'E O'],
      recurring: true,
      join: 'https://meet.google.com/abc-defg-hij',
    }),
    event({
      id: 'review',
      title: 'Design review',
      start: at(12),
      end: at(42),
      attendees: ['F P', 'G Q', 'H R'],
      organizer: true,
      join: 'https://meet.google.com/xyz-abcd-efg',
    }),
    event({ id: 'supplier', kind: 'call', title: 'Supplier call', location: 'Phone', start: at(50), end: at(65) }),
    event({ id: 'focus', kind: 'focus', title: 'Focus block', start: at(80), end: at(140) }),
    event({
      id: 'retro',
      title: 'Sprint retro',
      location: 'Room 2',
      start: at(150),
      end: at(180),
      attendees: ['J S', 'K T', 'L U', 'M V'],
      recurring: true,
    }),
  ]
}

/**
 * The made-up day Seti's own tests and screenshots read in place of Wispr Flow, behind the same
 * switch, when the operator sets `SETI_RICH_STATUS_DEMO=1`.
 */
export const demoProvider = (): Provider => ({
  id: 'wispr',
  label: 'Wispr Flow',
  demo: true,
  read: async (now) => Promise.resolve({ ok: true, events: demoDay(now) }),
})

const DEMO_TRACK_MS = 225_000

/** A made-up track that plays on a loop, in place of Spotify under the same demo switch. */
export const demoMusic = async (): Promise<MusicRead> =>
  Promise.resolve({
    ok: true,
    playing: {
      kind: 'track',
      title: 'Long Drive Home',
      by: 'The Placeholders',
      playing: true,
      progress_ms: Date.now() % DEMO_TRACK_MS,
      duration_ms: DEMO_TRACK_MS,
      key: 'track:demo',
    },
  })
