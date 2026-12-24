import { describe, expect, it } from 'vitest'
import { EXCERPT_CHARS, excerptOf, replyingOf } from './plain-replying.js'

describe('excerptOf', () => {
  it('keeps the first lines as plain text, without blank lines, quoted history or hidden marks', () => {
    const text =
      'Hi team,\r\n\r\n  Can   we ship \u202Etxt.exe\u202C on Friday?\u200B\n> On Monday someone wrote:\n> old text'
    expect(excerptOf(text)).toBe('Hi team,\nCan we ship txt.exe on Friday?')
  })

  it('redacts secrets before it cuts the text', () => {
    const excerpt = excerptOf('use password: horse-battery-staple for the test box')
    expect(excerpt).not.toContain('horse-battery-staple')
    expect(excerpt).toContain('for the test box')
  })

  it('keeps at most four lines and a capped length, and nothing for empty text', () => {
    expect(excerptOf('one\ntwo\nthree\nfour\nfive')).toBe('one\ntwo\nthree\nfour')
    expect(excerptOf('y'.repeat(1000))).toHaveLength(EXCERPT_CHARS)
    expect(excerptOf(' \n\u200B\n')).toBeNull()
  })
})

describe('replyingOf', () => {
  it('cleans each line and falls back for a missing place', () => {
    const seen = { where: null, from: 'Dana\u202E Reyes\n', at: 'Mon, 1 Dec 2026', text: 'Ready?' }
    expect(replyingOf(seen, 'No subject')).toEqual({
      where: 'No subject',
      from: 'Dana Reyes',
      at: 'Mon, 1 Dec 2026',
      excerpt: 'Ready?',
    })
  })

  it('is absent when the read named neither a sender nor any text', () => {
    expect(replyingOf({ where: 'Plan', from: null, at: 'today', text: ' ' }, 'x')).toBeNull()
  })
})
