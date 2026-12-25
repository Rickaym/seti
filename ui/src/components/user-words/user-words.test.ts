import type { UserWordsReceipt } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { citedPost, lapseLine, receiptState } from './user-words'

const CITED = '2026-12-01T10:00:00.000Z'
const HOUR = 3_600_000

const receipt = (extra: Partial<UserWordsReceipt> = {}): UserWordsReceipt => ({
  kind: 'message',
  task_id: 'task-a',
  handle: 'alpha',
  source_id: '7',
  said_at: '2026-12-01T09:58:00.000Z',
  words: 'Yes, go ahead',
  later: 0,
  ...extra,
})

describe('receiptState', () => {
  it('is unread and standing until the recipient reads it within 24 hours', () => {
    expect(receiptState({ receipt: receipt(), citedAt: CITED }, Date.parse(CITED) + HOUR)).toEqual({
      read: null,
      lapse: null,
    })
  })

  it('counts reads and expires by the cite time when Seti has not said', () => {
    const read = receipt({ read_at: '2026-12-01T10:05:00.000Z', reads: 3 })
    expect(receiptState({ receipt: read, citedAt: CITED }, Date.parse(CITED) + 25 * HOUR)).toEqual({
      read: { at: '2026-12-01T10:05:00.000Z', count: 3 },
      lapse: 'expired',
    })
  })

  it("takes Seti's word on a lapse over the clock", () => {
    const now = Date.parse(CITED) + 25 * HOUR
    expect(receiptState({ receipt: receipt(), citedAt: CITED, lapsed: 'withdrawn' }, now).lapse).toBe('withdrawn')
    expect(receiptState({ receipt: receipt(), citedAt: CITED, lapsed: null }, now).lapse).toBeNull()
  })
})

describe('lapseLine', () => {
  it('names the citing agent where it matters', () => {
    expect(lapseLine('withdrawn', '@alpha')).toContain("@alpha's conversation")
    expect(lapseLine('agent_archived', '@alpha')).toBe('No longer stands: @alpha is archived.')
    expect(lapseLine('expired', '@alpha')).toContain('24 hours')
  })
})

describe('citedPost', () => {
  const posted = (extra: Record<string, unknown>) =>
    JSON.stringify({ message: { id: 41, to_handle: 'beta', text: 'Please merge' }, deliveries: [], ...extra }, null, 1)

  it('reads the acknowledgement Seti gave the citing agent', () => {
    expect(
      citedPost(posted({ user_words: { kind: 'answer', said_at: '2026-12-01T09:58:00.000Z', characters: 12 } })),
    ).toEqual({
      messageId: 41,
      to: '@beta',
      ack: { kind: 'answer', said_at: '2026-12-01T09:58:00.000Z', characters: 12 },
    })
  })

  it('finds nothing in a post without one, a malformed ack or text that is not JSON', () => {
    expect(citedPost(posted({}))).toBeNull()
    expect(citedPost(posted({ user_words: { kind: 'other', said_at: 'x', characters: 1 } }))).toBeNull()
    expect(citedPost('The user has muted you; "user_words" never went')).toBeNull()
  })
})
