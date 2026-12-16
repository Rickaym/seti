import type { CalendarEvent, Provider } from './presence.js'
import type { MusicRead } from './spotify.js'

const MIN = 60_000

/**
 * A made-up day around `now`, the same at every read within a minute: a meeting with five people
 * that ends in 12 minutes, an all-hands on now the user has not answered, the next meeting right
 * after the first, a declined one, two later events and a focus block; the calls are on Google
 * Meet, Zoom, Microsoft Teams and Webex, one each.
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
      join: 'https://zoom.us/j/1234567890',
    }),
    event({
      id: 'all-hands',
      title: 'All-hands',
      start: at(-5),
      end: at(25),
      attendees: ['N W', 'O X', 'P Y', 'Q Z'],
      response: 'needs_action',
      join: 'https://teams.microsoft.com/l/meetup-join/all-hands',
    }),
    event({
      id: 'vendor',
      title: 'Vendor sync',
      start: at(30),
      end: at(45),
      response: 'declined',
      join: 'https://example.webex.com/meet/vendor',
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
