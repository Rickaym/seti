import { describe, expect, it } from 'vitest'
import { demoDay } from './demo.js'
import {
  cleanEvent,
  initialsOf,
  presenceOf,
  sourceStatus,
  STALE_MS,
  type CalendarEvent,
  type PresenceItem,
  type Reading,
} from './presence.js'
import { readingsCache, REFRESH_MS } from './readings.js'

const NOW = Date.parse('2026-12-14T15:18:00Z')
const MIN = 60_000
const DAY = { start: Date.parse('2026-12-14T00:00:00Z'), end: Date.parse('2026-12-15T00:00:00Z') }
const at = (minutes: number) => new Date(NOW + minutes * MIN).toISOString()
const DEMO = { id: 'demo', label: 'Demo calendar' }

const event = (fields: Partial<CalendarEvent> & Pick<CalendarEvent, 'id'>): CalendarEvent => ({
  kind: 'meeting',
  title: 'Sync',
  location: null,
  start: at(-10),
  end: at(20),
  attendees: [],
  organizer: false,
  recurring: false,
  join: null,
  ...fields,
})

const items = (events: CalendarEvent[]) =>
  events.map((one) => cleanEvent('demo', one)).filter((item): item is PresenceItem => item !== null)

const reading = (events: CalendarEvent[], syncedAt: number | null = NOW, error: string | null = null): Reading => ({
  items: items(events),
  syncedAt,
  error,
})

const NO_ANSWER = { ok: false as const, error: 'The calendar timed out' }

const day = (events: CalendarEvent[], left: ReadonlySet<string> = new Set()) =>
  presenceOf([{ provider: DEMO, reading: reading(events) }], NOW, DAY, left)

describe('the demo day', () => {
  it('has a meeting with five people on now beside an all-hands under way, the next in 12 minutes', () => {
    const presence = day(demoDay(new Date(NOW)))
    expect(presence.now).toMatchObject({
      id: 'demo:weekly',
      title: 'Platform weekly',
      detail: 'Google Meet',
      people: 5,
      initials: ['AK', 'BL', 'CM', 'DN'],
      ends: at(12),
      join: 'https://meet.google.com/abc-defg-hij',
    })
    expect(presence.next).toMatchObject({ title: 'Design review', started: at(12), detail: 'Zoom' })
    expect(presence.agenda.map((item) => [item.title, item.response])).toEqual([
      ['All-hands', null],
      ['Platform weekly', null],
      ['Design review', 'accepted'],
      ['Vendor sync', null],
      ['Supplier call', null],
      ['Focus block', null],
      ['Sprint retro', null],
    ])
    expect(presence.sources).toEqual([
      {
        id: 'demo',
        label: 'Demo calendar',
        state: 'ok',
        synced_at: new Date(NOW).toISOString(),
        error: null,
        demo: false,
      },
    ])
  })
})

describe('what is on now and next', () => {
  it('puts a meeting before focus before away, and the latest to start first', () => {
    const presence = day([
      event({ id: 'away', kind: 'away', start: at(-60), end: at(60) }),
      event({ id: 'focus', kind: 'focus', start: at(-30), end: at(30) }),
      event({ id: 'early', start: at(-20), end: at(30) }),
      event({ id: 'late', start: at(-5), end: at(30) }),
    ])
    expect(presence.now?.id).toBe('demo:late')
    expect(day([event({ id: 'away', kind: 'away' }), event({ id: 'focus', kind: 'focus' })]).now?.id).toBe('demo:focus')
  })

  it('names as next only a meeting or call starting within the hour', () => {
    expect(day([event({ id: 'soon', start: at(60), end: at(90) })]).next?.id).toBe('demo:soon')
    expect(day([event({ id: 'later', start: at(61), end: at(90) })]).next).toBeNull()
    expect(day([event({ id: 'focus', kind: 'focus', start: at(5), end: at(90) })]).next).toBeNull()
    expect(day([event({ id: 'call', kind: 'call', start: at(5), end: at(30) })]).next?.id).toBe('demo:call')
  })

  it('leaves out of now a meeting the user left, while the agenda keeps it', () => {
    const presence = day([event({ id: 'left' })], new Set(['demo:left']))
    expect(presence.now).toBeNull()
    expect(presence.agenda.map((item) => item.id)).toEqual(['demo:left'])
  })

  it('merges sources in time order, once per id, and keeps the agenda to the day', () => {
    const other = { id: 'other', label: 'Other' }
    const second = items([event({ id: 'x', start: at(30), end: at(40) })]).map((item) => ({ ...item, id: 'other:x' }))
    const presence = presenceOf(
      [
        { provider: DEMO, reading: reading([event({ id: 'b', start: at(40), end: at(50) })]) },
        { provider: other, reading: { items: [...second, ...second], syncedAt: NOW, error: null } },
        {
          provider: DEMO,
          reading: reading([event({ id: 'tomorrow', start: '2026-12-15T09:00:00Z', end: '2026-12-15T10:00:00Z' })]),
        },
      ],
      NOW,
      DAY,
      new Set(),
    )
    expect(presence.agenda.map((item) => item.id)).toEqual(['other:x', 'demo:b'])
    expect(presence.sources.map((source) => source.id)).toEqual(['demo', 'other', 'demo'])
  })
})

describe('cleaning what a calendar says', () => {
  it('puts titles, places and names through plainLine, and drops events whose times make no sense', () => {
    const item = cleanEvent(
      'demo',
      event({
        id: 'e1',
        title: '\u202eStand\nup\u0007 '.padEnd(200, 'x'),
        location: 'Room\u200b 4\r\nupstairs',
        attendees: ['\u2066Ada King\u2069', '   ', 'bo'],
      }),
    )
    expect(item?.title).toMatch(/^Stand up/)
    expect(item?.title.length).toBeLessThanOrEqual(80)
    expect(item?.title).not.toMatch(/[\u202e\n]/)
    expect(item?.title.includes('\u0007')).toBe(false)
    expect(item?.detail).toBe('Room 4 upstairs')
    expect(item?.initials).toEqual(['AK', 'B'])
    expect(item?.people).toBe(3)
    expect(cleanEvent('demo', event({ id: 'e2', title: '\u200b' }))?.title).toBe('Busy')
    expect(cleanEvent('demo', event({ id: 'e3', start: at(10), end: at(10) }))).toBeNull()
    expect(cleanEvent('demo', event({ id: 'e4', start: 'soon' }))).toBeNull()
  })

  it('keeps only an allowed join link, and names its service as the detail', () => {
    expect(
      cleanEvent('demo', event({ id: 'a', join: ['http', '//meet.google.com/x'].join(':'), location: 'Lobby' })),
    ).toMatchObject({
      join: null,
      detail: 'Lobby',
    })
    expect(cleanEvent('demo', event({ id: 'b', join: 'https://acme.zoom.us/j/1', location: 'Lobby' }))).toMatchObject({
      join: 'https://acme.zoom.us/j/1',
      detail: 'Zoom',
    })
  })

  it('takes initials from the first and last words', () => {
    expect(initialsOf('ada lovelace king')).toBe('AK')
    expect(initialsOf('Zoe')).toBe('Z')
    expect(initialsOf('42 <> !')).toBe('')
  })
})

describe('how a source stands', () => {
  it('is ok when fresh, stale when old or failing after it worked, an error when it never worked', () => {
    expect(sourceStatus(DEMO, null, NOW).state).toBe('off')
    expect(sourceStatus(DEMO, reading([]), NOW).state).toBe('ok')
    expect(sourceStatus(DEMO, reading([], NOW - STALE_MS - 1), NOW).state).toBe('stale')
    expect(sourceStatus(DEMO, reading([], NOW - MIN, 'timed out'), NOW)).toMatchObject({
      state: 'stale',
      error: 'timed out',
    })
    expect(sourceStatus(DEMO, reading([], null, 'no\u0000 login\n'), NOW)).toMatchObject({
      state: 'error',
      synced_at: null,
      error: 'no login',
    })
  })

  it('reads a source at most once a minute, and keeps the last events when a read fails', async () => {
    const read = readingsCache()
    const answers = [
      { ok: true as const, events: [event({ id: 'kept' })] },
      { ok: false as const, error: 'The calendar timed out' },
    ]
    let calls = 0
    const provider = {
      ...DEMO,
      read: async () => {
        calls += 1
        return Promise.resolve(answers[calls - 1] ?? { ok: false as const, error: 'gone' })
      },
    }
    const first = await read(provider, NOW)
    expect(await read(provider, NOW + REFRESH_MS - 1)).toBe(first)
    expect(calls).toBe(1)
    const failed = await read(provider, NOW + REFRESH_MS)
    expect(failed).toMatchObject({ syncedAt: NOW, error: 'The calendar timed out' })
    expect(failed.items.map((item) => item.id)).toEqual(['demo:kept'])
    const thrown = await readingsCache()({ ...DEMO, read: async () => Promise.reject(new Error('boom')) }, NOW)
    expect(thrown).toEqual({ items: [], syncedAt: null, error: 'boom', guests: new Map() })
  })

  it('lets the kept events go once the last read that worked is older than the staleness window', async () => {
    const read = readingsCache()
    let calls = 0
    const provider = {
      ...DEMO,
      read: async () => {
        calls += 1
        return Promise.resolve(
          calls === 1 ? { ok: true as const, events: [event({ id: 'kept', end: at(60) })] } : NO_ANSWER,
        )
      },
    }
    await read(provider, NOW)
    const stale = await read(provider, NOW + STALE_MS)
    expect(stale.items.map((item) => item.id)).toEqual(['demo:kept'])
    expect(sourceStatus(DEMO, stale, NOW + STALE_MS)).toMatchObject({ state: 'stale', synced_at: at(0) })
    const expired = await read(provider, NOW + STALE_MS + REFRESH_MS)
    expect(expired).toMatchObject({ items: [], syncedAt: NOW, error: 'The calendar timed out' })
    expect(
      presenceOf([{ provider: DEMO, reading: expired }], NOW + STALE_MS + REFRESH_MS, DAY, new Set()).now,
    ).toBeNull()
  })

  it('shares one read among requests that arrive while it runs', async () => {
    const read = readingsCache()
    let calls = 0
    const provider = {
      ...DEMO,
      read: async () => {
        calls += 1
        return Promise.resolve({ ok: true as const, events: [event({ id: 'once' })] })
      },
    }
    const [a, b] = await Promise.all([read(provider, NOW), read(provider, NOW + 10)])
    expect(a).toBe(b)
    expect(calls).toBe(1)
  })
})
