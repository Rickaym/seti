import type { CalendarEvent, Provider } from './presence.js'

const MIN = 60_000

/** The title the meeting in progress has unless a test names its own. */
export const DEMO_TITLE = 'Platform weekly'

/**
 * A made-up day around `now`, the same at every read within a minute: a meeting with five people
 * that ends in 12 minutes, the next one right after it, two later events and a focus block.
 */
export function demoDay(now: Date, title: string): CalendarEvent[] {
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
      title,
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

/** The made-up calendar Seti's own tests and screenshots use; `title` names its meeting on now. */
export const demoProvider = (title: string): Provider => ({
  id: 'demo',
  label: 'Demo calendar',
  read: async (now) => Promise.resolve({ ok: true, events: demoDay(now, title) }),
})
