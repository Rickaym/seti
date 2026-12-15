import { describe, expect, it } from 'vitest'
import { cardState, dayAround, elapsed, factOf, liveAt, minutes, minutesUntil, stateLine } from './format.js'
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
  response: null,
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
    const next = item({ id: 'demo:next', started: at(12), ends: at(42) })
    expect(cardState(presence({ now: item({}), next }), NOW)?.kind).toBe('meeting')
    expect(cardState(presence({ now: item({ kind: 'call' }), next }), NOW)?.kind).toBe('meeting')
    expect(cardState(presence({ now: item({ kind: 'focus' }), next }), NOW)).toEqual({
      kind: 'next',
      item: next,
      asOf: null,
    })
    expect(cardState(presence({ now: item({ kind: 'focus' }) }), NOW)?.kind).toBe('focus')
    expect(cardState(presence({ now: item({ kind: 'away' }) }), NOW)?.kind).toBe('away')
    expect(cardState(presence({}), NOW)).toBeNull()
    expect(cardState(undefined, NOW)).toBeNull()
  })

  it('lets go of a meeting at its end, and puts next up on from its start, however old the poll', () => {
    const next = item({ id: 'demo:next', title: 'Design review', started: at(12), ends: at(42) })
    const last = presence({ now: item({}), next })
    const card = (offset: number) => cardState(last, NOW + offset * MIN)
    expect(card(11.9)).toMatchObject({ kind: 'meeting', item: { id: 'demo:x' } })
    expect(card(12)).toMatchObject({ kind: 'meeting', item: { id: 'demo:next' } })
    expect(card(41.9)).toMatchObject({ kind: 'meeting', item: { id: 'demo:next' } })
    expect(card(42)).toBeNull()
    expect(cardState(presence({ now: item({}) }), NOW + 12 * MIN)).toBeNull()
    const focus = presence({ now: item({ kind: 'focus', ends: at(30) }), next })
    expect(cardState(focus, NOW + 20 * MIN)).toMatchObject({ kind: 'meeting', item: { id: 'demo:next' } })
    expect(cardState(focus, NOW + 50 * MIN)).toBeNull()
    expect(liveAt(last, NOW + 12 * MIN)).toEqual({ now: next, next: null })
  })

  it('never counts down past the end: the last minute still says 1 min', () => {
    const last = NOW + 12 * MIN - 1000
    expect(factOf(item({}), last)).toBe('Ends in 1 min')
    const state = cardState(presence({ next: item({ started: at(12), ends: at(42) }) }), last)
    expect(state === null ? '' : stateLine(state, last)).toBe('Next up in 1 min: Platform weekly')
    expect(elapsed(at(-18), last)).toBe('29:59')
  })

  it('marks the card with when its source last worked while that source is stale', () => {
    const synced = at(-7)
    const source = { id: 'demo', label: 'Demo', synced_at: synced, error: 'No answer', demo: false }
    const stale = cardState(presence({ now: item({}), sources: [{ ...source, state: 'stale' }] }), NOW)
    expect(stale?.asOf).toBe(synced)
    expect(stale === null ? '' : stateLine(stale, NOW)).toMatch(
      /^In a meeting: Platform weekly, as of \d+:\d\d\s[AP]M$/,
    )
    expect(cardState(presence({ now: item({}), sources: [{ ...source, state: 'ok' }] }), NOW)?.asOf).toBeNull()
  })

  it('names one calendar fact: the end when near, else Organizer, else Recurring', () => {
    expect(factOf(item({ flags: { organizer: true, recurring: true } }), NOW)).toBe('Ends in 12 min')
    expect(factOf(item({ ends: at(40), flags: { organizer: true, recurring: true } }), NOW)).toBe('Organizer')
    expect(factOf(item({ ends: at(40), flags: { organizer: false, recurring: true } }), NOW)).toBe('Recurring')
    expect(factOf(item({ ends: at(40) }), NOW)).toBeNull()
  })

  it('says the kicker and title in one line for the rail', () => {
    expect(stateLine({ kind: 'meeting', item: item({}), asOf: null }, NOW)).toBe('In a meeting: Platform weekly')
    expect(stateLine({ kind: 'next', item: item({ started: at(12) }), asOf: null }, NOW)).toBe(
      'Next up in 12 min: Platform weekly',
    )
    expect(stateLine({ kind: 'focus', item: item({ kind: 'focus' }), asOf: null }, NOW)).toMatch(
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
