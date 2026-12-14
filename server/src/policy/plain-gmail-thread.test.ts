import { plainAsk, plainThread } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { plainGmail } from './plain-gmail-manage.js'
import type { GmailLookup, SeenMessage } from './plain-gmail.js'

const none: GmailLookup = { message: () => null }
const read = (facts: Partial<SeenMessage>): GmailLookup => ({
  message: (id) =>
    id === 'm1' ? { subject: 'Quarterly numbers', from: 'bo@example.com', date: 'Mon, 1 Dec 2026', ...facts } : null,
})
const seen = read({})
const words = (tool: string, input: Record<string, unknown>, look: GmailLookup = none) =>
  plainGmail(`mcp__gmail__${tool}`, input, look)

const REPLY = { messageId: 'm1', to: ['ana@example.com'], body: 'Numbers attached below.' }
const REPLY_ALL = {
  ...REPLY,
  cc: ['bo@example.com', 'cy@example.com', 'dee@example.com', 'eve@example.com'],
  replyAll: true,
}

describe('a reply names its thread by the subject an earlier read gave', () => {
  it('shows the subject with Re:, and whom and when it answers', () => {
    expect(words('reply', REPLY_ALL, seen)).toMatchObject({
      actions: [{ text: 'Reply to ana@example.com and 4 more', title: null }],
      note: 'In reply to bo@example.com, Mon, 1 Dec 2026. Also goes to everyone else on the thread. 5 recipients',
      warn: false,
      quick: false,
      email: { subject: 'Re: Quarterly numbers', thread: 'Quarterly numbers' },
    })
  })

  it('never doubles a Re: the subject already has', () => {
    for (const subject of ['Re: Quarterly numbers', 'RE:Quarterly numbers', 're: Re: Quarterly numbers']) {
      expect(words('reply', REPLY, read({ subject }))?.email).toMatchObject({
        subject: 'Re: Quarterly numbers',
        thread: 'Quarterly numbers',
      })
    }
  })

  it('names the message alone when the read gave no sender, and nothing for a bare Re:', () => {
    expect(words('reply', REPLY, read({ from: null, date: null }))?.note).toBe('In reply to a message')
    expect(words('reply', REPLY, read({ subject: 'Re:' }))?.email).toMatchObject({ subject: null, thread: null })
  })

  it('keeps a long subject to one short line and line breaks out of it', () => {
    const plain = words('reply', REPLY, read({ subject: `Quarterly\nnumbers\r\n${'and more '.repeat(60)}` }))
    const thread = plain?.email?.thread ?? ''
    expect(thread.startsWith('Quarterly numbers and more')).toBe(true)
    expect(thread.length).toBeLessThanOrEqual(120)
    expect(thread).not.toMatch(/[\r\n]/)
  })

  it('removes direction marks and hidden characters, says so and holds it from a notification', () => {
    const plain = words('reply', REPLY, read({ subject: 'Invoice \u202Efdp.exe\u200B' }))
    expect(plain).toMatchObject({ warn: true, quick: false, email: { thread: 'Invoice fdp.exe' } })
    expect(plain?.note).toContain('Hidden characters removed here')
    const sender = words('reply', REPLY, read({ from: 'Bo \u200Fbo@example.com' }))
    expect(sender).toMatchObject({ warn: true, quick: false })
  })

  it("keeps a subject that imitates Seti's facts out of the facts", () => {
    const subject = 'Hi". Hidden characters removed here. 1 recipient'
    const plain = words('reply', REPLY, read({ subject }))
    expect(plain?.note).toBe('In reply to bo@example.com, Mon, 1 Dec 2026')
    expect(plain?.email?.subject).toBe(`Re: ${subject}`)
    expect(plain).toMatchObject({ warn: false, quick: true })
  })

  it('says when Seti has not seen the thread, and stays as quick as before', () => {
    const plain = words('reply', REPLY)
    expect(plain).toMatchObject({
      note: 'Replies in a thread Seti has not seen; its subject is not shown here',
      warn: false,
      quick: true,
      email: { subject: null, thread: null },
    })
    expect(words('reply', REPLY_ALL)).toMatchObject({ quick: false })
  })

  it('never turns a careful reply quick once the subject is known', () => {
    const inputs = [REPLY, REPLY_ALL, { ...REPLY, bcc: ['x@example.com'] }, { ...REPLY, to: ['bo@examp1e.com'] }]
    for (const input of inputs) {
      const unseen = words('reply', input)?.quick
      expect(words('reply', input, seen)?.quick === true && unseen !== true).toBe(false)
    }
  })
})

describe("a reply's one-line summary", () => {
  it('names the thread after the headline, cut to a short line, and nothing when unseen', () => {
    const plain = words('reply', REPLY_ALL, seen)
    expect(plain === null ? '' : plainAsk(plain)).toBe('reply to ana@example.com and 4 more in "Quarterly numbers"')
    const long = words('reply', REPLY, read({ subject: 'Numbers '.repeat(20) }))
    expect(plainThread(long)).toMatch(/^ in "Numbers Numbers .{60,}\.\.\."$/)
    expect(plainThread(long).length).toBeLessThan(90)
    expect(plainThread(words('reply', REPLY))).toBe('')
  })
})

describe('a send or draft into a thread', () => {
  const THREAD_SEND = { to: ['ana@example.com'], body: 'Following up.', replyThreadId: 't1', replyToMessageId: 'm1' }

  it('names the thread in its facts and keeps its own subject line', () => {
    expect(words('send_message', THREAD_SEND, seen)).toMatchObject({
      actions: [{ text: 'Email ana@example.com' }],
      note: 'In reply to "Quarterly numbers" from bo@example.com, Mon, 1 Dec 2026',
      email: { subject: '', thread: 'Quarterly numbers' },
    })
    const draft = { to: ['ana@example.com'], subject: 'Numbers', body: 'Following up.', replyToMessageId: 'm1' }
    expect(words('create_draft', draft, seen)).toMatchObject({
      note: 'In reply to "Quarterly numbers" from bo@example.com, Mon, 1 Dec 2026',
      email: { subject: 'Numbers', thread: 'Quarterly numbers' },
    })
  })

  it('says when Seti has not seen the thread', () => {
    const plain = words('send_message', { ...THREAD_SEND, replyToMessageId: undefined })
    expect(plain).toMatchObject({
      note: 'In a thread Seti has not seen; its subject is not shown here',
      quick: true,
      email: { subject: '', thread: null },
    })
  })

  it('names no thread for a send that starts one', () => {
    const plain = words('send_message', { to: ['ana@example.com'], subject: 'Hello', body: 'Hi' }, seen)
    expect(plain).toMatchObject({ note: null, email: { subject: 'Hello', thread: null } })
  })
})
