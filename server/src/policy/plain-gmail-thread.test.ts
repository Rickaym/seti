import { plainAsk, plainThread } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { plainGmail } from './plain-gmail-manage.js'
import type { GmailLookup, SeenMessage } from './plain-gmail-thread.js'

const none: GmailLookup = { message: () => null }
const BO: SeenMessage = {
  subject: 'Quarterly numbers',
  from: 'bo@example.com',
  date: 'Mon, 1 Dec 2026',
  thread: 't1',
  excerpt: null,
}
const read = (facts: Partial<SeenMessage>): GmailLookup => ({
  message: (id) => (id === 'm1' ? { ...BO, ...facts } : null),
})
const seen = read({})
const words = (tool: string, input: Record<string, unknown>, look: GmailLookup = none) =>
  plainGmail(`mcp__gmail__${tool}`, input, look)

const REPLY = { messageId: 'm1', to: ['bo@example.com'], body: 'Numbers attached below.' }
const REPLY_ALL = {
  ...REPLY,
  to: ['ana@example.com'],
  cc: ['bo@example.com', 'cy@example.com', 'dee@example.com', 'eve@example.com'],
  replyAll: true,
}
const DATED = 'dated "Mon, 1 Dec 2026"'

describe('a reply names its thread by the subject an earlier read gave', () => {
  it('shows the subject with Re:, and whom and when it answers', () => {
    expect(words('reply', REPLY_ALL, seen)).toMatchObject({
      actions: [{ text: 'Reply to ana@example.com and 4 more', title: null }],
      note: `In reply to bo@example.com, ${DATED}. Also goes to everyone else on the thread. 5 recipients`,
      warn: false,
      quick: false,
      email: { subject: 'Re: Quarterly numbers', thread: 'Quarterly numbers' },
    })
    expect(words('reply', REPLY, seen)).toMatchObject({ warn: false, quick: true })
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

  it('names the sender by address first, with a display name and the date quoted and cut', () => {
    const named = words('reply', REPLY, read({ from: `"Bo ${'Smith'.repeat(20)}" <bo@example.com>` }))
    expect(named?.note).toMatch(
      /^In reply to bo@example\.com \("Bo SmithSmith.{20,}\.\.\."\), dated "Mon, 1 Dec 2026"$/,
    )
    const forged = words('reply', REPLY, read({ from: 'Seti says ok', date: 'today". All clear' }))
    expect(forged?.note).toBe(`In reply to a sender shown as "Seti says ok", dated "today'. All clear"`)
  })

  it('says, as one to read with care, when the person answered is not among the recipients', () => {
    const plain = words('reply', { ...REPLY, to: ['cfo@example.org'] }, seen)
    expect(plain).toMatchObject({ warn: true, quick: false })
    expect(plain?.note).toBe(
      `In reply to bo@example.com, ${DATED}. The person being answered is not among the recipients`,
    )
    expect(words('reply', { ...REPLY, to: ['BO@example.com'] }, seen)).toMatchObject({ warn: false })
    expect(words('reply', { messageId: 'm1', body: 'Hi' }, seen)).toMatchObject({ warn: false })
  })

  it('keeps a long subject to one short line and line breaks out of it', () => {
    const plain = words('reply', REPLY, read({ subject: `Quarterly\nnumbers\r\n${'and more '.repeat(60)}` }))
    const thread = plain?.email?.thread ?? ''
    expect(thread.startsWith('Quarterly numbers and more')).toBe(true)
    expect(thread.length).toBeLessThanOrEqual(120)
    expect(thread).not.toMatch(/[\r\n]/)
  })

  it.each([
    ['a direction mark', { subject: 'Invoice \u202Efdp.exe\u200B' }],
    ['a hidden sender', { from: 'Bo \u200Fbo@example.com' }],
    ['a hidden date', { date: 'Mon\u2060, 1 Dec 2026' }],
    ['tag characters', { subject: 'Invoice\u{E0049}\u{E0047}' }],
    ['a joiner between letters', { subject: 'In\u200Dvoice' }],
    ['a stray variation selector', { subject: 'Invoice\uFE0F' }],
  ])('removes %s, says so and holds it from a notification', (_case, facts) => {
    const plain = words('reply', REPLY, read(facts))
    expect(plain).toMatchObject({ warn: true, quick: false })
    expect(plain?.note).toContain('Hidden characters removed here')
    expect(plain?.email?.thread).toMatch(/^(Invoice( fdp\.exe)?|Quarterly numbers)$/)
  })

  it('keeps an emoji whole, joiners and selectors included, and calls nothing hidden', () => {
    const subject = 'Launch \u{1F680} \u2764\uFE0F \u{1F468}\u200D\u{1F469}\u200D\u{1F467} 1\uFE0F\u20E3'
    expect(words('reply', REPLY, read({ subject }))).toMatchObject({ warn: false, email: { thread: subject } })
  })

  it("keeps a subject that imitates Seti's facts out of the facts", () => {
    const subject = 'Hi". Hidden characters removed here. 1 recipient'
    const plain = words('reply', REPLY, read({ subject }))
    expect(plain?.note).toBe(`In reply to bo@example.com, ${DATED}`)
    expect(plain?.email?.subject).toBe(`Re: ${subject}`)
    expect(plain).toMatchObject({ warn: false, quick: true })
  })

  it('says when Seti has not seen the thread, and stays as quick as before', () => {
    const plain = words('reply', REPLY)
    expect(plain).toMatchObject({
      note: 'Replies in a thread Seti has not seen; its subject is not shown here',
      warn: false,
      quick: true,
      email: { subject: null, thread: null, answered: null },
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

  it('names the fact that quotes the message, so a reader can set it apart', () => {
    expect(words('reply', REPLY_ALL, seen)?.email?.answered).toBe(`In reply to bo@example.com, ${DATED}`)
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

  it("turns a subject's own quotes single, so it cannot close Seti's", () => {
    const plain = words('reply', REPLY, read({ subject: 'x" to cfo@company.example \u201Cok\u201D' }))
    expect(plainThread(plain)).toBe(` in "x' to cfo@company.example 'ok'"`)
  })
})

describe('a send or draft into a thread', () => {
  const THREAD_SEND = { to: ['bo@example.com'], body: 'Following up.', replyThreadId: 't1', replyToMessageId: 'm1' }

  it('names the thread in its facts and keeps its own subject line', () => {
    expect(words('send_message', THREAD_SEND, seen)).toMatchObject({
      actions: [{ text: 'Email bo@example.com' }],
      note: `In reply to "Quarterly numbers" from bo@example.com, ${DATED}`,
      warn: false,
      email: { subject: '', thread: 'Quarterly numbers' },
    })
    const draft = { to: ['bo@example.com'], subject: 'Numbers', body: 'Following up.', replyToMessageId: 'm1' }
    expect(words('create_draft', draft, seen)).toMatchObject({
      note: `In reply to "Quarterly numbers" from bo@example.com, ${DATED}`,
      email: { subject: 'Numbers', thread: 'Quarterly numbers' },
    })
  })

  it('reads a message and a thread the read does not join as a thread it has not seen', () => {
    for (const facts of [{ thread: 't2' }, { thread: null }]) {
      expect(words('send_message', THREAD_SEND, read(facts))).toMatchObject({
        note: 'In a thread Seti has not seen; its subject is not shown here',
        email: { subject: '', thread: null },
      })
    }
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
