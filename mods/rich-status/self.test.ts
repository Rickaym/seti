import { describe, expect, it } from 'vitest'
import { hashOf } from './left.js'
import type { Answer, Guest, PresenceItem, Reading } from './presence.js'
import { guestKey } from './self-key.js'
import { candidatesOf, withOwnAnswers } from './self.js'

const item = (id: string): PresenceItem => ({
  id,
  kind: 'meeting',
  title: id,
  detail: null,
  started: '2026-12-15T14:50:00.000Z',
  ends: '2026-12-15T15:20:00.000Z',
  people: 3,
  initials: [],
  flags: { organizer: false, recurring: false },
  response: null,
  join: null,
})

const guest = (name: string, response: Answer | null, extra: Partial<Guest> = {}): Guest => ({
  key: guestKey(null, name) ?? name,
  name,
  response,
  organizer: false,
  ...extra,
})

const readingOf = (guests: Record<string, Guest[]>): Reading => ({
  items: Object.keys(guests).map(item),
  syncedAt: 0,
  error: null,
  guests: new Map(Object.entries(guests)),
})

const pickOf = async (name: string) => ({ hash: await hashOf(guestKey(null, name) ?? '') })

const answers = async (reading: Reading, pick: Awaited<ReturnType<typeof pickOf>> | { none: true } | null) =>
  (await withOwnAnswers(reading, pick)).items.map((one) => one.response)

describe('the attendee the user picked', () => {
  it.each<[Answer | null, Answer | null]>([
    ['accepted', 'accepted'],
    ['tentative', 'tentative'],
    ['declined', 'declined'],
    ['needs_action', 'needs_action'],
    [null, null],
  ])('gives each event the answer %s of that attendee', async (response, answer) => {
    const reading = readingOf({ a: [guest('Pat Moss', 'accepted'), guest('Sam Reed', response)] })
    expect(await answers(reading, await pickOf('Sam Reed'))).toEqual([answer])
  })

  it('counts an organiser as accepted, and leaves events without the pick unchanged', async () => {
    const reading = readingOf({
      mine: [guest('Sam Reed', 'needs_action', { organizer: true })],
      other: [guest('Pat Moss', 'declined')],
    })
    expect(await answers(reading, await pickOf('Sam Reed'))).toEqual(['accepted', null])
  })

  it('matches a name without case or extra spaces, and treats two matches on one event as unknown', async () => {
    const spaced = readingOf({ a: [guest('  sam   REED ', 'declined')] })
    expect(await answers(spaced, await pickOf('Sam Reed'))).toEqual(['declined'])
    const twice = readingOf({ a: [guest('Sam Reed', 'declined'), guest('sam reed', 'accepted')] })
    expect(await answers(twice, await pickOf('Sam Reed'))).toEqual([null])
  })

  it('changes nothing without a pick, or after none of the names was the user', async () => {
    const reading = readingOf({ a: [guest('Sam Reed', 'declined')] })
    expect(await answers(reading, null)).toEqual([null])
    expect(await answers(reading, { none: true })).toEqual([null])
  })

  it('lists the names across the events read, most frequent first, by the hash of each key', async () => {
    const reading = readingOf({
      a: [guest('Sam Reed', null), guest('Pat Moss', null)],
      b: [guest('Sam Reed', null)],
      c: [guest('sam reed', null), guest('Ann Bell', null)],
    })
    const listed = await candidatesOf([reading])
    expect(listed.map((one) => [one.name, one.events])).toEqual([
      ['Sam Reed', 3],
      ['Ann Bell', 1],
      ['Pat Moss', 1],
    ])
    expect(listed[0]?.id).toBe((await pickOf('Sam Reed')).hash)
  })

  it('keys a person by their address when the source gives one', () => {
    expect(guestKey(' Sam@Example.org ', 'Sam Reed')).toBe('email:sam@example.org')
    expect(guestKey(null, 'Sam  Reed')).toBe('name:sam reed')
    expect(guestKey(null, ' ')).toBeNull()
  })
})
