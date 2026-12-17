import type { Answer, CalendarEvent, Guest, Provider } from './presence.js'
import { guestKey } from './self-key.js'
import type { MusicRead } from './spotify-schedule.js'
import type { MusicSource } from './spotify.js'

const MIN = 60_000

/** The made-up user of the demo day, whom the user can pick as themselves. */
const DEMO_SELF = 'Avery Kim'

/** The people on a made-up event, each having accepted but the demo user, who answered `own`. */
const guestsOf = (names: readonly string[], own: Answer = 'accepted'): Guest[] =>
  names.map((name) => ({
    key: guestKey(null, name) ?? name,
    name,
    response: name === DEMO_SELF ? own : 'accepted',
    organizer: false,
  }))

/**
 * A made-up day around `now`, the same at every read within a minute: a meeting with five people
 * that ends in 12 minutes, an all-hands under way that the demo user has not answered, the next
 * meeting right after the first, one the demo user declined, two later events and a focus block;
 * the calls are on Google Meet, Zoom, Microsoft Teams and Webex, one each.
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
      attendees: [DEMO_SELF, 'Blake Lee', 'Casey Moss', 'Drew Nash', 'Ellis Ortiz'],
      guests: guestsOf([DEMO_SELF, 'Blake Lee', 'Casey Moss', 'Drew Nash', 'Ellis Ortiz']),
      recurring: true,
      join: 'https://meet.google.com/abc-defg-hij',
    }),
    event({
      id: 'review',
      title: 'Design review',
      start: at(12),
      end: at(42),
      attendees: ['Finley Park', 'Gray Quinn', 'Harper Reed'],
      organizer: true,
      join: 'https://zoom.us/j/1234567890',
    }),
    event({
      id: 'all-hands',
      title: 'All-hands',
      start: at(-25),
      end: at(25),
      attendees: ['Noel Ward', 'Oakley Xu', 'Parker Young', 'Quinn Zane', DEMO_SELF],
      guests: guestsOf(['Noel Ward', 'Oakley Xu', 'Parker Young', 'Quinn Zane', DEMO_SELF], 'needs_action'),
      join: 'https://teams.microsoft.com/l/meetup-join/all-hands',
    }),
    event({
      id: 'vendor',
      title: 'Vendor sync',
      start: at(30),
      end: at(45),
      attendees: [DEMO_SELF, 'Rowan Sky'],
      guests: guestsOf([DEMO_SELF, 'Rowan Sky'], 'declined'),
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
      attendees: ['Jordan Sun', 'Kai Tran', 'Lane Uri', 'Morgan Vale'],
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

/** Two made-up covers, each a 2 by 2 PNG the card draws as a soft gradient. */
const DUSK =
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR42mPQM4mr8MhjOJIX8mZVAgAgDAVr8x978wAAAABJRU5ErkJggg=='
const DAWN =
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR42mNwa+qZtm8Vg0ZAXt60fQAo/gX7eRFDTwAAAABJRU5ErkJggg=='

const DEMO_TRACKS = [
  { id: 'demo-1', title: 'Long Drive Home', by: 'The Placeholders', duration: 225_000, cover: DUSK },
  { id: 'demo-2', title: 'Paper Lanterns', by: 'Avery and the Examples', duration: 192_000, cover: DAWN },
] as const

const DEMO_LOOP_MS = DEMO_TRACKS.reduce((sum, track) => sum + track.duration, 0)

/** Where the demo starts: 25 seconds before the first track ends, so a change of song comes soon. */
const DEMO_START_MS = 200_000

/** The demo track at `at` into the loop, and how far into it. */
function demoAt(at: number): { track: (typeof DEMO_TRACKS)[number]; progress: number } {
  let left = at % DEMO_LOOP_MS
  for (const track of DEMO_TRACKS) {
    if (left < track.duration) {
      return { track, progress: left }
    }
    left -= track.duration
  }
  return { track: DEMO_TRACKS[0], progress: 0 }
}

/**
 * Two made-up tracks on a loop with their covers, in place of Spotify under the same demo switch,
 * starting near the first one's end each time the source is turned on; nothing reaches a network.
 */
export function demoMusic(): MusicSource {
  let started: number | null = null
  return {
    demo: true,
    read: async (): Promise<MusicRead> => {
      const now = Date.now()
      started ??= now
      const { track, progress } = demoAt(now - started + DEMO_START_MS)
      return Promise.resolve({
        ok: true,
        playing: {
          kind: 'track',
          title: track.title,
          by: track.by,
          playing: true,
          progress_ms: progress,
          duration_ms: track.duration,
          key: `track:${track.id}`,
          coverUrl: `demo:${track.id}`,
        },
      })
    },
    image: async (url) => {
      const track = DEMO_TRACKS.find((one) => `demo:${one.id}` === url)
      return Promise.resolve(track === undefined ? null : { type: 'image/png', base64: track.cover })
    },
    reset: () => {
      started = null
    },
  }
}
