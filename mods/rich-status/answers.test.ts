import { describe, expect, it } from 'vitest'
import { cardState, stateLine } from './format.js'
import { peopleLine, stackOf } from './people.js'
import { cleanEvent, presenceOf, type Answer, type CalendarEvent, type Reading } from './presence.js'
import { eventsOf } from './wispr-events.js'

const NOW = Date.parse('2026-12-15T15:00:00Z')
const MIN = 60_000
const at = (offset: number) => new Date(NOW + offset * MIN).toISOString()

/** One Wispr Flow event whose attendees include the user's own entry, marked as theirs. */
const wisprEvent = (own: Record<string, unknown> | null, extra: Record<string, unknown> = {}) => ({
  calendar_id: 'cal-1',
  title: 'Weekly',
  start: at(-10),
  end: at(20),
  attendees: [{ name: 'Ada King', email: 'ak@example.org', response: 'accepted' }, ...(own === null ? [] : [own])],
  ...extra,
})

function answerOf(event: unknown) {
  const read = eventsOf({ content: [], structuredContent: { events: [event] } })[0]
  return read === undefined ? 'missing' : read.response
}

describe("the user's own answer to an event", () => {
  it.each([
    ['accepted', 'accepted'],
    ['tentative', 'tentative'],
    ['declined', 'declined'],
    ['needs_action', 'needs_action'],
    ['needsAction', 'needs_action'],
  ])('reads %s from the entry the source marks as the user', (response, answer) => {
    expect(answerOf(wisprEvent({ name: 'Me', self: true, response }))).toBe(answer)
    expect(answerOf(wisprEvent({ name: 'Me', is_self: true, response_status: response }))).toBe(answer)
  })

  it('takes an organiser entry as accepted, and an event-level answer for the user', () => {
    expect(answerOf(wisprEvent({ self: true, organizer: true, response: 'needs_action' }))).toBe('accepted')
    expect(answerOf(wisprEvent(null, { my_response: 'declined' }))).toBe('declined')
  })

  it('guesses nothing when no entry is marked as the user, so the event counts as attended', () => {
    expect(answerOf(wisprEvent({ name: 'Me', email: 'me@example.org', response: 'declined' }))).toBeNull()
    expect(answerOf(wisprEvent(null))).toBeNull()
    expect(answerOf(wisprEvent({ self: 'yes', response: 'declined' }))).toBeNull()
  })
})

const event = (id: string, response: Answer | null, start = -10, end = 20): CalendarEvent => ({
  id,
  kind: 'meeting',
  title: id,
  location: null,
  start: at(start),
  end: at(end),
  attendees: [],
  organizer: false,
  recurring: false,
  join: 'https://meet.google.com/abc-defg-hij',
  response,
})

function dayOf(events: CalendarEvent[]) {
  const items = events.map((one) => cleanEvent('wispr', one)).filter((one) => one !== null)
  const reading: Reading = { items, syncedAt: NOW, error: null }
  const provider = { id: 'wispr', label: 'Wispr Flow' }
  return presenceOf([{ provider, reading }], NOW, { start: NOW - 12 * 60 * MIN, end: NOW + 12 * 60 * MIN }, new Set())
}

describe('what an answer makes of the card', () => {
  it.each([
    ['accepted', 'meeting', 'In a meeting: x'],
    ['tentative', 'meeting', 'Maybe in a meeting: x'],
    [null, 'meeting', 'In a meeting: x'],
    ['needs_action', 'calendar', 'On your calendar now: x'],
  ] as const)('shows a meeting answered %s as %s', (response, kind, line) => {
    const state = cardState(dayOf([event('x', response)]), NOW)
    expect(state?.kind).toBe(kind)
    expect(state === null ? null : stateLine(state, NOW)).toBe(line)
  })

  it('never shows a declined meeting as on now or next, while the agenda still lists it', () => {
    const presence = dayOf([event('gone', 'declined'), event('later', 'declined', 10, 40)])
    expect(presence.now).toBeNull()
    expect(presence.next).toBeNull()
    expect(cardState(presence, NOW)).toBeNull()
    expect(presence.agenda.map((item) => item.response)).toEqual(['declined', 'declined'])
  })

  it('prefers a meeting the user attends over one they have not answered', () => {
    const presence = dayOf([event('open', 'needs_action', -2), event('mine', 'accepted', -20)])
    expect(presence.now?.id).toBe('wispr:mine')
    expect(cardState(presence, NOW)?.kind).toBe('meeting')
  })

  it('prefers a meeting the user accepted over a later one they answered maybe', () => {
    const presence = dayOf([event('maybe', 'tentative', -2), event('yes', 'accepted', -20)])
    expect(presence.now?.id).toBe('wispr:yes')
    const state = cardState(presence, NOW)
    expect(state === null ? null : stateLine(state, NOW)).toBe('In a meeting: yes')
  })

  it('offers an unanswered meeting next as next up, unchanged', () => {
    const state = cardState(dayOf([event('soon', 'needs_action', 8, 30)]), NOW)
    expect(state?.kind).toBe('next')
  })
})

describe('the people stack on the tile', () => {
  it('shows up to three circles, the last +N when more are on it, and none for one person', () => {
    expect(stackOf(['AK'], 1)).toEqual([])
    expect(stackOf([], 0)).toEqual([])
    expect(stackOf(['AK', 'BL'], 2)).toEqual(['AK', 'BL'])
    expect(stackOf(['AK', 'BL', 'CM'], 3)).toEqual(['AK', 'BL', 'CM'])
    expect(stackOf(['AK', 'BL', 'CM', 'DN'], 7)).toEqual(['AK', 'BL', '+5'])
    expect(stackOf([], 4)).toEqual(['+4'])
  })

  it('lists the initials it knows in the tooltip, never a name', () => {
    expect(peopleLine(['AK', 'BL'], 5)).toBe('5 people: AK, BL and 3 more')
    expect(peopleLine(['AK', 'BL'], 2)).toBe('2 people: AK, BL')
    expect(peopleLine([], 3)).toBe('3 people')
  })
})
