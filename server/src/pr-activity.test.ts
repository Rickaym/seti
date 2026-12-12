import { describe, expect, it } from 'vitest'
import { withActivity } from './pr-activity.js'
import type { PrSnapshot } from './pr-events.js'

const NOW = Date.parse('2026-12-10T12:00:00.000Z')
const AT = new Date(NOW).toISOString()
const EARLIER = '2026-12-01T08:00:00.000Z'

const base: PrSnapshot = {
  state: 'open',
  conflicting: false,
  ci: null,
  head: { ref: 'feat/x', oid: 'aaa' },
  review_ids: [],
  comment_ids: [],
  active_at: EARLIER,
}

const plain = (): PrSnapshot => ({
  state: 'open',
  conflicting: false,
  ci: null,
  head: { ref: 'feat/x', oid: 'aaa' },
  review_ids: [],
  comment_ids: [],
})

describe('withActivity', () => {
  it('stamps the first sighting and keeps the time while nothing changes', () => {
    expect(withActivity(undefined, plain(), false, NOW).active_at).toBe(AT)
    expect(withActivity(base, plain(), false, NOW).active_at).toBe(EARLIER)
  })

  it('stamps a push, a check result, a review, a comment and a new state', () => {
    const changes: Partial<PrSnapshot>[] = [
      { head: { ref: 'feat/x', oid: 'bbb' } },
      { ci: { oid: 'aaa', state: 'failure', failing: ['test'] } },
      { review_ids: ['r1'] },
      { comment_ids: ['c1'] },
      { state: 'merged' },
      { conflicting: true },
    ]
    for (const change of changes) {
      expect(withActivity(base, { ...plain(), ...change }, false, NOW).active_at).toBe(AT)
    }
  })

  it('stamps a post of others as asked and keeps the time until the next one', () => {
    const next = { ...plain(), comment_ids: ['c1'] }
    expect(withActivity(base, next, true, NOW).asked_at).toBe(AT)
    expect(withActivity(base, next, false, NOW).asked_at).toBeUndefined()
    expect(withActivity({ ...base, asked_at: EARLIER }, plain(), false, NOW).asked_at).toBe(EARLIER)
  })
})
