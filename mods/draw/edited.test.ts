import { describe, expect, it } from 'vitest'
import { editedAgo } from './edited.js'

describe('when a drawing was edited', () => {
  const now = Date.parse('2026-12-04T12:00:00Z')

  it.each([
    ['2026-12-04T11:59:30Z', 'just now'],
    ['2026-12-04T11:55:00Z', '5 minutes ago'],
    ['2026-12-04T09:00:00Z', '3 hours ago'],
    ['2026-12-03T12:00:00Z', 'yesterday'],
    ['2026-11-20T12:00:00Z', '2 weeks ago'],
    ['not a time', 'just now'],
  ])('reads %s as %s', (at, words) => {
    expect(editedAgo(at, now)).toBe(words)
  })
})
