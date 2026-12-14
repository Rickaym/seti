import type { ModMcpApi, ModMcpResult } from '@seti/mod-api'
import { describe, expect, it } from 'vitest'
import { presenceOf } from './presence.js'
import { readingsCache } from './readings.js'
import { eventsOf } from './wispr-events.js'
import { NOT_OFFERED, NOT_READ, WISPR_SERVER, wisprProvider } from './wispr.js'

const NOW = new Date('2026-12-14T15:18:00Z')
const MIN = 60_000
const at = (offset: number) => new Date(NOW.getTime() + offset * MIN).toISOString()

type Answer = ModMcpResult | Error

/**
 * Seti's read as the mod meets it: the server's listing with its marks, a refusal with 403 or 404
 * for a tool it does not list as read-only, and the calls the server itself took.
 */
function fakeHost(listing: Record<string, { readOnly: boolean; answer: () => Answer }>) {
  const ran: string[] = []
  const asked: string[] = []
  const mcp: ModMcpApi = {
    call: async (server, tool) => {
      asked.push(tool)
      const entry = listing[tool]
      if (server !== WISPR_SERVER || entry === undefined) {
        return Promise.reject(Object.assign(new Error(`${server} does not list ${tool}`), { status: 404 }))
      }
      if (!entry.readOnly) {
        return Promise.reject(Object.assign(new Error(`${tool} is not marked read-only`), { status: 403 }))
      }
      ran.push(tool)
      const answer = entry.answer()
      return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer)
    },
  }
  return { mcp, ran, asked }
}

const structured = (value: unknown): ModMcpResult => ({ content: [], structuredContent: value })
const texted = (value: string): ModMcpResult => ({ content: [{ type: 'text', text: value }], structuredContent: null })

const MEETING = {
  calendar_id: 'cal-1',
  title: 'Platform weekly',
  start: at(-10),
  end: at(20),
  conference_url: 'https://meet.google.com/abc-defg-hij',
  attendees: [{ name: 'Ada King', email: 'ak@example.org' }, { email: 'bo@example.org' }, 'Cy Long'],
  attendee_count: 7,
}

describe('reading Wispr Flow', () => {
  it('reads the day with a read-only calendar search and maps its meeting leniently', async () => {
    const host = fakeHost({
      search_calendar_events: { readOnly: true, answer: () => structured({ events: [MEETING], has_more: false }) },
    })
    const result = await wisprProvider(host.mcp).read(NOW)
    expect(result).toEqual({
      ok: true,
      events: [
        {
          id: 'cal-1',
          kind: 'meeting',
          title: 'Platform weekly',
          location: null,
          start: at(-10),
          end: at(20),
          attendees: ['Ada King', 'Cy Long'],
          people: 7,
          organizer: false,
          recurring: false,
          join: 'https://meet.google.com/abc-defg-hij',
        },
      ],
      upcomingOnly: false,
    })
    expect(host.ran).toEqual(['search_calendar_events'])
  })

  it('never has the server run a tool it does not mark read-only, and falls back to the next', async () => {
    const host = fakeHost({
      search_calendar_events: { readOnly: false, answer: () => structured({ events: [MEETING] }) },
      list_upcoming_meetings: { readOnly: true, answer: () => texted(JSON.stringify({ meetings: [MEETING] })) },
    })
    const provider = wisprProvider(host.mcp)
    expect(await provider.read(NOW)).toMatchObject({ ok: true, events: [{ id: 'cal-1' }] })
    expect(host.ran).toEqual(['list_upcoming_meetings'])
    await provider.read(new Date(NOW.getTime() + 5 * MIN))
    expect(host.asked).toEqual(['search_calendar_events', 'list_upcoming_meetings', 'list_upcoming_meetings'])
  })

  it('keeps a meeting that was next up through its scheduled time when only upcoming meetings answer', async () => {
    let clock = NOW.getTime()
    const review = { ...MEETING, calendar_id: 'cal-2', title: 'Design review', start: at(2), end: at(32) }
    const upcoming = () => (Date.parse(review.start) > clock ? [review] : [])
    const host = fakeHost({
      search_calendar_events: { readOnly: false, answer: () => structured({ events: [review] }) },
      list_upcoming_meetings: { readOnly: true, answer: () => structured({ meetings: upcoming() }) },
    })
    const provider = wisprProvider(host.mcp)
    const read = readingsCache()
    const day = { start: clock - 12 * 60 * MIN, end: clock + 12 * 60 * MIN }
    const card = async (minutes: number) => {
      clock = NOW.getTime() + minutes * MIN
      const reading = await read(provider, clock)
      const presence = presenceOf([{ provider, reading }], clock, day, new Set())
      return { now: presence.now?.title ?? null, next: presence.next?.title ?? null }
    }
    expect(await card(0)).toEqual({ now: null, next: 'Design review' })
    expect(await card(4)).toEqual({ now: 'Design review', next: null })
    expect(await card(20)).toEqual({ now: 'Design review', next: null })
    expect(await card(31)).toEqual({ now: 'Design review', next: null })
    expect(await card(35)).toEqual({ now: null, next: null })
    expect(host.ran.every((tool) => tool === 'list_upcoming_meetings')).toBe(true)
    expect(host.ran).toHaveLength(5)
  })

  it('says plainly when no readable calendar tool is listed, and asks again only after an hour', async () => {
    const host = fakeHost({ create_event: { readOnly: false, answer: () => structured({}) } })
    const provider = wisprProvider(host.mcp)
    expect(await provider.read(NOW)).toEqual({ ok: false, error: NOT_OFFERED })
    expect(await provider.read(new Date(NOW.getTime() + 30 * MIN))).toEqual({ ok: false, error: NOT_OFFERED })
    expect(host.asked).toEqual(['search_calendar_events', 'list_upcoming_meetings'])
    expect(host.ran).toEqual([])
    await provider.read(new Date(NOW.getTime() + 61 * MIN))
    expect(host.asked).toHaveLength(4)
  })

  it('says it could not be read when the sign-in is missing or the server fails', async () => {
    const failing = (status: number) =>
      fakeHost({
        search_calendar_events: {
          readOnly: true,
          answer: () => Object.assign(new Error('refused'), { status }),
        },
      })
    expect(await wisprProvider(failing(409).mcp).read(NOW)).toEqual({
      ok: false,
      error: `${NOT_READ}; sign in to it in Settings, MCP servers`,
    })
    for (const status of [429, 502, 504]) {
      expect(await wisprProvider(failing(status).mcp).read(NOW)).toEqual({ ok: false, error: NOT_READ })
    }
    const thrown = fakeHost({ search_calendar_events: { readOnly: true, answer: () => new Error('socket hang up') } })
    expect(await wisprProvider(thrown.mcp).read(NOW)).toEqual({ ok: false, error: NOT_READ })
  })
})

describe('mapping what Wispr Flow answers', () => {
  it('treats malformed and partial answers as no events, never as a failure', () => {
    for (const result of [
      structured(null),
      structured('events'),
      structured({ events: 'none' }),
      structured([null, 7, 'x', [], {}]),
      texted('not json'),
      texted('{"events": [{"title": 3}]}'),
      { content: [null, 4, { text: 5 }], structuredContent: undefined } as unknown as ModMcpResult,
    ]) {
      expect(eventsOf(result)).toEqual([])
    }
  })

  it('reads other field names, nested times and links in the location, and skips all-day events', () => {
    const events = eventsOf(
      structured({
        items: [
          {
            id: 'e2',
            summary: 'Retro',
            start: { dateTime: '2026-12-14T16:00:00+01:00' },
            end: { dateTime: '2026-12-14T16:30:00+01:00' },
            location: 'https://acme.zoom.us/j/1',
            organizer: { self: true },
            recurringEventId: 'r1',
          },
          { title: 'Holiday', start: '2026-12-14', end: '2026-12-15' },
          { title: 'No end', start_time: at(5) },
          { start_time: at(30), end_time: at(40), attendees: 'many', attendee_count: 'x' },
        ],
      }),
    )
    expect(events).toEqual([
      expect.objectContaining({
        id: 'e2',
        title: 'Retro',
        start: '2026-12-14T15:00:00.000Z',
        location: null,
        join: 'https://acme.zoom.us/j/1',
        organizer: true,
        recurring: true,
      }),
      expect.objectContaining({ id: `${at(30)}#3`, title: '', attendees: [], people: 0 }),
    ])
  })
})
