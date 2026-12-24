import { requestPlainSchema } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { EXCERPT_CHARS, excerptOf, replyingOf } from './plain-replying.js'

describe('excerptOf', () => {
  it('keeps the text with its paragraphs, without quoted history, hidden marks or extra blank lines', () => {
    const text =
      'Hi team,\r\n\r\n\r\n  Can   we ship \u202Etxt.exe\u202C on Friday?\u200B\nThe build is green.\n\n' +
      '> On Monday someone wrote:\n> old text\n\nThanks\n\n'
    expect(excerptOf(text)).toEqual({
      text: 'Hi team,\n\nCan we ship txt.exe on Friday?\nThe build is green.\n\nThanks',
      cut: false,
    })
  })

  it('redacts secrets before it cuts the text', () => {
    const excerpt = excerptOf(`${'word '.repeat(795)}use password: horse-battery-staple for the test box`)
    expect(excerpt?.text).not.toContain('horse-battery')
    expect(excerpt?.text).not.toContain('staple')
  })

  it('keeps a long message whole up to its cap, then cuts at a word and says so', () => {
    const lines = Array.from({ length: 60 }, (_, i) => `Line ${String(i + 1)} of the message.`)
    expect(excerptOf(lines.join('\n'))?.text.split('\n')).toHaveLength(60)
    const long = excerptOf('word '.repeat(1000))
    expect(long?.cut).toBe(true)
    expect(long?.text.length).toBeLessThanOrEqual(EXCERPT_CHARS)
    expect(long?.text.endsWith('word')).toBe(true)
    expect(long?.text.endsWith('...')).toBe(false)
    expect(excerptOf('y'.repeat(5000))?.text).toHaveLength(EXCERPT_CHARS)
  })

  it('says the text is cut when the read cut it first, and gives nothing for empty text', () => {
    expect(excerptOf('The start of it', true)).toEqual({ text: 'The start of it', cut: true })
    expect(excerptOf(' \n\u200B\n')).toBeNull()
  })
})

describe('replyingOf', () => {
  const seen = { kind: 'reply' as const, where: null, from: null, fromHint: null, at: null, text: null }

  it('cleans each line, falls back for a missing place and says when it removed hidden text', () => {
    const read = { ...seen, from: 'Dana\u202E Reyes\n', fromHint: 'Slack user U0DANA0001', at: 'today', text: 'Ready?' }
    expect(replyingOf(read, 'No subject')).toEqual({
      replying: {
        kind: 'reply',
        where: 'No subject',
        from: 'Dana Reyes',
        fromHint: 'Slack user U0DANA0001',
        at: 'today',
        excerpt: 'Ready?',
        cut: false,
      },
      hid: true,
    })
    expect(replyingOf({ ...read, from: 'Dana' }, 'x')?.hid).toBe(false)
  })

  it('is absent when the read named neither a sender nor any text', () => {
    expect(replyingOf({ ...seen, where: 'Plan', at: 'today', text: ' ' }, 'x')).toBeNull()
  })
})

describe('a stored request from before the text was kept whole', () => {
  it('still parses, as text Seti did not cut', () => {
    const replying = { kind: 'reply', where: 'Plan', from: 'Dana', fromHint: null, at: null, excerpt: 'Ready?...' }
    const action = { text: 'Reply to Dana', title: null, quoted: false }
    const plain = { actions: [action], note: null, warn: false, quick: false, message: null, replying }
    expect(requestPlainSchema.parse(plain).replying).toMatchObject({ excerpt: 'Ready?...', cut: false })
  })
})
