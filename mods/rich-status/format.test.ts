import { describe, expect, it } from 'vitest'
import { cardState, dayAround, elapsed, factOf, minutes, minutesUntil, stateLine } from './format.js'
import type { Presence, PresenceItem } from './presence.js'

const NOW = Date.parse('2026-12-14T15:18:30Z')
const MIN = 60_000
const at = (offset: number) => new Date(NOW + offset * MIN).toISOString()

const item = (fields: Partial<PresenceItem>): PresenceItem => ({
  id: 'demo:x',
  kind: 'meeting',
  title: 'Platform weekly',
  detail: null,
  started: at(-18),
  ends: at(12),
  people: 0,
  initials: [],
  flags: { organizer: false, recurring: false },
  join: null,
  ...fields,
})

const presence = (fields: Partial<Presence>): Presence => ({
  now: null,
  next: null,
  agenda: [],
  sources: [],
  ...fields,
})

describe('what the card shows', () => {
  it('shows a meeting on now before next up, next up before focus or away, and nothing else', () => {
    const next = item({ id: 'demo:next', started: at(12) })
    expect(cardState(presence({ now: item({}), next }))?.kind).toBe('meeting')
    expect(cardState(presence({ now: item({ kind: 'call' }), next }))?.kind).toBe('meeting')
    expect(cardState(presence({ now: item({ kind: 'focus' }), next }))).toEqual({ kind: 'next', item: next })
    expect(cardState(presence({ now: item({ kind: 'focus' }) }))?.kind).toBe('focus')
    expect(cardState(presence({ now: item({ kind: 'away' }) }))?.kind).toBe('away')
    expect(cardState(presence({}))).toBeNull()
    expect(cardState(undefined)).toBeNull()
  })

  it('names one calendar fact: the end when near, else Organizer, else Recurring', () => {
    expect(factOf(item({ flags: { organizer: true, recurring: true } }), NOW)).toBe('Ends in 12 min')
    expect(factOf(item({ ends: at(40), flags: { organizer: true, recurring: true } }), NOW)).toBe('Organizer')
    expect(factOf(item({ ends: at(40), flags: { organizer: false, recurring: true } }), NOW)).toBe('Recurring')
    expect(factOf(item({ ends: at(40) }), NOW)).toBeNull()
  })

  it('says the kicker and title in one line for the rail', () => {
    expect(stateLine({ kind: 'meeting', item: item({}) }, NOW)).toBe('In a meeting: Platform weekly')
    expect(stateLine({ kind: 'next', item: item({ started: at(12) }) }, NOW)).toBe('Next up in 12 min: Platform weekly')
    expect(stateLine({ kind: 'focus', item: item({ kind: 'focus' }) }, NOW)).toMatch(
      /^Focus block until \d+:\d\d [AP]M$/,
    )
  })
})

describe('times in words', () => {
  it('rounds minutes up and writes hours', () => {
    expect(minutesUntil(at(12), NOW)).toBe(12)
    expect(minutesUntil(at(11.5), NOW)).toBe(12)
    expect(minutesUntil(at(-3), NOW)).toBe(0)
    expect(minutes(12)).toBe('12 min')
    expect(minutes(60)).toBe('1 h')
    expect(minutes(65)).toBe('1 h 5 min')
  })

  it('runs the elapsed clock in minutes and seconds, with hours past the first', () => {
    expect(elapsed(at(-18), NOW)).toBe('18:00')
    expect(elapsed(new Date(NOW - 62_000).toISOString(), NOW)).toBe('1:02')
    expect(elapsed(at(-62), NOW)).toBe('1:02:00')
    expect(elapsed(at(5), NOW)).toBe('0:00')
  })

  it("takes today from this browser's own midnight to the next", () => {
    const { from, to } = dayAround(NOW)
    const start = new Date(from)
    expect([start.getHours(), start.getMinutes()]).toEqual([0, 0])
    expect(Date.parse(from)).toBeLessThanOrEqual(NOW)
    expect(Date.parse(to)).toBeGreaterThan(NOW)
    expect(new Date(to).getDate()).not.toBe(start.getDate())
  })
})
