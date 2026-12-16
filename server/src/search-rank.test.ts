import { describe, expect, it } from 'vitest'
import { bestByWords, fuse, nearestTo, queryIntent, queryWords, sentences, snippetAt } from './search-rank.js'

describe('fuse', () => {
  it('rewards documents both lists found and recent ones among equals', () => {
    const now = Date.parse('2026-09-28T12:00:00Z')
    const fresh = '2026-09-28T11:00:00Z'
    const old = '2026-06-01T00:00:00Z'
    const ranked = fuse(
      [
        { id: 1, score: 0.5, at: old, archived: false },
        { id: 2, score: 0.4, at: fresh, archived: false },
      ],
      [
        { id: 2, score: 0.9, at: fresh, archived: false },
        { id: 3, score: 0.8, at: old, archived: false },
      ],
      now,
    )
    expect(ranked[0]?.id).toBe(2)
    expect(ranked.find((hit) => hit.id === 3)?.text).toBe(0)
  })

  it('ranks documents of archived tasks below equal ones of active tasks', () => {
    const now = Date.parse('2026-09-28T12:00:00Z')
    const at = '2026-09-20T00:00:00Z'
    const ranked = fuse(
      [
        { id: 1, score: 1, at, archived: true },
        { id: 2, score: 0.9, at, archived: false },
      ],
      [],
      now,
    )
    expect(ranked.map((hit) => [hit.id, hit.archived])).toEqual([
      [2, false],
      [1, true],
    ])
  })
})

describe('queryWords', () => {
  it('lowercases, drops single letters and repeats', () => {
    expect(queryWords('Did the PII task decide? PII, a b redaction!')).toEqual([
      'did',
      'the',
      'pii',
      'task',
      'decide',
      'redaction',
    ])
  })
})

describe('queryIntent', () => {
  it('takes the topic of a question about one, and leaves other queries whole', () => {
    expect(queryIntent('What did we decide about brute force logins?')).toEqual({
      topic: 'brute force logins',
      about: true,
    })
    expect(queryIntent('conversations regarding disaster recovery')).toEqual({
      topic: 'disaster recovery',
      about: true,
    })
    expect(queryIntent('migration timed out')).toEqual({ topic: 'migration timed out', about: false })
    expect(queryIntent('about')).toEqual({ topic: 'about', about: false })
  })
})

describe('fuse for a question about a topic', () => {
  it('puts the nearest meaning above a document that only shares a word, and drops far ones', () => {
    const now = Date.parse('2026-09-28T12:00:00Z')
    const at = '2026-09-20T00:00:00Z'
    const text = [{ id: 1, score: 1, at, archived: false }]
    const vector = [
      { id: 2, score: 0.6, at, archived: false },
      { id: 3, score: 0.2, at, archived: false },
    ]
    expect(fuse(text, vector, now, true).map((hit) => hit.id)).toEqual([2, 1])
    expect(fuse(text, vector, now, false).map((hit) => hit.id)).toEqual([1, 2])
  })

  it('lets recency break near ties only', () => {
    const now = Date.parse('2026-09-28T12:00:00Z')
    const hits = [
      { id: 1, score: 1, at: '2026-06-01T00:00:00Z', archived: false },
      { id: 3, score: 1, at: '2026-06-01T00:00:00Z', archived: false },
      { id: 2, score: 1, at: '2026-09-28T11:00:00Z', archived: false },
    ]
    expect(fuse(hits, [], now).map((hit) => hit.id)).toEqual([1, 2, 3])
  })
})

describe('snippets', () => {
  const body =
    'I read the code and its tests first. Nothing else imports it.\nThe staging deploy failed because the migration ' +
    'timed out. I split it into batches.'

  it('picks the sentence with the most query words, with the next one when it is short', () => {
    const all = sentences(body)
    expect(all).toHaveLength(4)
    const index = bestByWords(all, queryWords('why did the migration time out'))
    expect(snippetAt(all, index)).toBe(
      'The staging deploy failed because the migration timed out. I split it into batches.',
    )
    expect(bestByWords(all, ['invoice'])).toBe(-1)
  })

  it('picks the vector nearest the query', () => {
    expect(
      nearestTo(
        [1, 0],
        [
          [0, 1],
          [0.9, 0.1],
          [0.5, 0.5],
        ],
      ),
    ).toBe(1)
  })
})
