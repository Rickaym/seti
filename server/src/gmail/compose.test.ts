import PostalMime, { type Address } from 'postal-mime'
import { describe, expect, it } from 'vitest'
import type { ReplyArgs } from './args.js'
import { composeReply } from './compose.js'
import type { Identity } from './identity.js'
import type { AnsweredMessage } from './message.js'
import { MESSAGE_ID, THREAD_ID } from './test-google.js'

const answered = (over: Partial<AnsweredMessage> = {}): AnsweredMessage => ({
  id: MESSAGE_ID,
  threadId: THREAD_ID,
  messageId: '<second.answer@mail.example.org>',
  references: '<first.answer@mail.example.org>',
  inReplyTo: '<first.answer@mail.example.org>',
  subject: 'Quarterly plan',
  from: 'Ada Example <ada@example.org>',
  replyTo: '',
  to: 'Owner Person <owner@example.com>, Bo Example <bo@example.net>',
  cc: 'Cy Example <cy@example.net>',
  date: 'Thu, 24 Dec 2026 13:14:00 +0000',
  internalDate: null,
  text: 'First line\nSecond line\n\nLast line',
  html: '<div dir="ltr"><p>First line<br>Second line</p><p>Last line</p></div>',
  images: [],
  ...over,
})

const args = (over: Partial<ReplyArgs> = {}): ReplyArgs => ({
  tool: 'reply',
  messageId: MESSAGE_ID,
  threadId: null,
  to: [],
  cc: [],
  bcc: [],
  body: 'Thanks, that works.',
  htmlBody: null,
  attachments: [],
  includeSignature: false,
  replyAll: false,
  subject: null,
  ...over,
})

const identity = (over: Partial<Identity> = {}): Identity => ({
  addresses: ['owner@example.com'],
  from: { address: 'owner@example.com', name: 'Owner Person' },
  signature: '<div>Owner Person<br>Example Ltd</div>',
  settingsRead: true,
  ...over,
})

async function compose(a: ReplyArgs = args(), m: AnsweredMessage = answered(), who: Identity = identity()) {
  const composed = await composeReply({ answered: m, args: a, identity: who, timeZone: 'Europe/Istanbul' })
  const raw = composed.raw.toString('latin1')
  return {
    composed,
    raw,
    parsed: await PostalMime.parse(composed.raw),
    head: raw.slice(0, raw.indexOf('\r\n\r\n')),
  }
}

const list = (value: Address | Address[] | undefined) =>
  [value ?? []].flat().flatMap((one) => (one.group === undefined ? [one.address] : one.group.map((box) => box.address)))

const bytes = (content: ArrayBuffer | Uint8Array | string | undefined) =>
  typeof content === 'string' || content === undefined
    ? Buffer.from(content ?? '')
    : Buffer.from(new Uint8Array(content))

const refsOf = (value: string | undefined) => value?.split(/\s+/).filter((one) => one !== '') ?? []

describe('composeReply', () => {
  it('threads the reply and keeps the thread subject', async () => {
    const { parsed, composed } = await compose()
    expect(parsed.inReplyTo).toBe('<second.answer@mail.example.org>')
    expect(refsOf(parsed.references)).toEqual(['<first.answer@mail.example.org>', '<second.answer@mail.example.org>'])
    expect(parsed.subject).toBe('Re: Quarterly plan')
    expect(list(parsed.from)).toEqual(['owner@example.com'])
    expect(list(parsed.to)).toEqual(['ada@example.org'])
    expect(parsed.cc).toBeUndefined()
    expect(composed.threadId).toBe(THREAD_ID)
    expect(composed.messageId).toMatch(/^<.+@example\.com>$/)
  })

  it('builds text and HTML alternatives with the quote under the new text', async () => {
    const { parsed, head } = await compose()
    expect(head).toMatch(/Content-Type: multipart\/alternative/)
    expect(parsed.text).toBe(
      'Thanks, that works.\n\nOn Thu, 24 Dec 2026 at 16:14, Ada Example <ada@example.org> wrote:\n\n' +
        '> First line\n> Second line\n>\n> Last line',
    )
    const html = String(parsed.html)
    expect(html).toContain('<div dir="ltr"><p>Thanks, that works.</p></div>')
    expect(html).toContain(
      '<div dir="ltr" class="gmail_attr">On Thu, 24 Dec 2026 at 16:14, Ada Example &lt;ada@example.org&gt; wrote:<br></div>',
    )
    expect(html).toContain('<blockquote class="gmail_quote"')
    expect(html).toContain('<p>First line<br>Second line</p>')
    expect(html.indexOf('Thanks')).toBeLessThan(html.indexOf('gmail_quote'))
  })

  it('computes reply-all and carries the Bcc in the raw message', async () => {
    const { parsed, head } = await compose(args({ replyAll: true, bcc: ['dee@example.net'] }))
    expect(list(parsed.to)).toEqual(['ada@example.org'])
    expect(list(parsed.cc)).toEqual(['bo@example.net', 'cy@example.net'])
    expect(head).toMatch(/^Bcc: dee@example\.net$/m)
  })

  it('replaces the agent subject on a thread-naming send_message', async () => {
    const send = args({ tool: 'send_message', subject: 'Something else', to: ['ada@example.org'] })
    const { parsed, composed } = await compose(send)
    expect(parsed.subject).toBe('Re: Quarterly plan')
    expect(composed.subjectReplaced).toBe(true)
  })

  it('encodes Turkish names and subjects and keeps every header line ASCII', async () => {
    const m = answered({
      subject: '\u015eirket g\u00fcndemi \u0130\u011f\u00fc',
      from: '"\u00c7a\u011flar \u015eim\u015fek" <cs@example.org>',
    })
    const who = identity({ from: { address: 'owner@example.com', name: '\u00d6zg\u00fcr Ya\u011fmur' } })
    const { parsed, head } = await compose(
      args({ body: 'Te\u015fekk\u00fcrler, g\u00f6r\u00fc\u015f\u00fcr\u00fcz.' }),
      m,
      who,
    )
    expect(head).toMatch(/^[\x20-\x7e\r\n\t]*$/)
    expect(parsed.subject).toBe('Re: \u015eirket g\u00fcndemi \u0130\u011f\u00fc')
    expect(parsed.from?.name).toBe('\u00d6zg\u00fcr Ya\u011fmur')
    expect(parsed.text).toContain('Te\u015fekk\u00fcrler, g\u00f6r\u00fc\u015f\u00fcr\u00fcz.')
    expect(parsed.text).toContain('\u00c7a\u011flar \u015eim\u015fek <cs@example.org> wrote:')
  })

  it('folds a long References header within the line limit and keeps the first and latest ids', async () => {
    const chain = Array.from({ length: 40 }, (_, n) => `<id${String(n)}.long-enough-local-part@mail.example.org>`)
    const { parsed, head } = await compose(args(), answered({ references: chain.join(' ') }))
    const refs = refsOf(parsed.references)
    expect(refs).toHaveLength(21)
    expect(refs[0]).toBe(chain[0])
    expect(refs.at(-1)).toBe('<second.answer@mail.example.org>')
    expect(head.split('\r\n').every((line) => line.length <= 78)).toBe(true)
    expect(head).toMatch(/^References: <id0\.[^\r\n]*\r\n [^\r\n]/m)
  })

  it('keeps every line of the message within 998 characters', async () => {
    const long = 'word '.repeat(2000)
    const { raw, parsed } = await compose(args({ body: long }), answered({ text: long, html: `<p>${long}</p>` }))
    expect(raw.split('\r\n').every((line) => line.length <= 998)).toBe(true)
    expect(parsed.text?.startsWith(long.trimEnd())).toBe(true)
  })

  it('quotes an HTML-only original as text too', async () => {
    const { parsed } = await compose(
      args(),
      answered({ text: null, html: '<p>Only <b>rich</b> text</p><p>Second</p>' }),
    )
    expect(parsed.text).toContain('wrote:\n\n> Only rich text\n>\n> Second')
    expect(String(parsed.html)).toContain('<p>Only <b>rich</b> text</p>')
  })

  it('quotes a plain-only original as escaped HTML', async () => {
    const { parsed } = await compose(args(), answered({ html: null, text: 'a < b\nc & d' }))
    expect(String(parsed.html)).toContain('<div dir="ltr">a &lt; b<br>c &amp; d</div></blockquote>')
    expect(parsed.text).toContain('> a < b\n> c & d')
  })

  it('makes a hostile original inert in the quote', async () => {
    const hostile =
      '<script>alert(1)</script><img src="x" onerror="alert(1)"><a href="javascript:x" onclick="y">l</a>' +
      '<form action="https://example.org"><input></form><img src="https://t.example.org/p.gif" width="1">'
    const { parsed } = await compose(args(), answered({ html: hostile, text: null }))
    const html = String(parsed.html)
    expect(html).not.toMatch(/<script|onerror|onclick|javascript:|<form|<input/i)
    expect(html).toContain('<img src="https://t.example.org/p.gif" width="1">')
  })

  it('sends the own text alone when the original has no body', async () => {
    const { parsed, composed } = await compose(args(), answered({ text: null, html: null }))
    expect(parsed.text).toBe('Thanks, that works.')
    expect(composed.quoted).toBe(false)
  })

  it('clips a quote past 2 MB and says so', async () => {
    const huge = 'x'.repeat(3 * 1024 * 1024)
    const { parsed, composed } = await compose(args(), answered({ text: huge, html: null }))
    expect(composed.clipped).toBe(true)
    expect(parsed.text?.endsWith('[Message clipped]')).toBe(true)
  })
})

describe('composeReply attachments', () => {
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')

  it('attaches files, shows inline images by cid:attN and the original images under new ids', async () => {
    const a = args({
      htmlBody: '<p>See <img src="cid:att1"></p>',
      attachments: [
        { content: Buffer.from('report body').toString('base64'), filename: 'report.txt', mimeType: 'text/plain' },
        { content: png.toString('base64'), filename: 'chart.png', mimeType: 'image/png', inline: true },
      ],
    })
    const m = answered({
      html: '<p>Logo <img src="cid:logo@mail.example.org"></p>',
      images: [{ cid: 'logo@mail.example.org', contentType: 'image/png', filename: 'logo.png', content: png }],
    })
    const { parsed, head, composed } = await compose(a, m)
    expect(head).toMatch(/Content-Type: multipart\/mixed/)
    const byName = new Map(parsed.attachments.map((one) => [one.filename, one]))
    expect(bytes(byName.get('report.txt')?.content).toString()).toBe('report body')
    expect(byName.get('report.txt')?.disposition).toBe('attachment')
    expect(byName.get('chart.png')?.contentId).toBe('<att1>')
    expect(byName.get('chart.png')?.disposition).toBe('inline')
    expect(bytes(byName.get('chart.png')?.content).equals(png)).toBe(true)
    expect(byName.get('logo.png')?.contentId).toBe('<seti-quoted-0>')
    expect(String(parsed.html)).toContain('<img src="cid:seti-quoted-0">')
    expect(composed.attachments).toBe(2)
  })

  it('refuses content that is not base64', async () => {
    await expect(compose(args({ attachments: [{ content: 'not base64 at all!' }] }))).rejects.toMatchObject({
      reason: 'bad_attachment',
    })
  })

  it('refuses attachments over 25 MB', async () => {
    const big = Buffer.alloc(26 * 1024 * 1024).toString('base64')
    await expect(compose(args({ attachments: [{ content: big }] }))).rejects.toMatchObject({ reason: 'too_large' })
  })

  it('cannot carry a line break into a header from a file name or the answered message', async () => {
    const a = args({
      attachments: [{ content: 'aGk=', filename: 'a.txt\r\nBcc: evil@example.net', mimeType: 'text/plain\r\nX: y' }],
    })
    const m = answered({ subject: 'Plan\r\nBcc: evil@example.net', messageId: '<a@x>\r\nBcc: evil@example.net' })
    const { raw } = await compose(a, m)
    expect(raw).not.toMatch(/^(Bcc|X):/im)
  })
})

describe('composeReply refusals and signature', () => {
  it('refuses a reply with no recipient or a recipient that is not an address', async () => {
    const own = answered({ from: 'owner@example.com', to: '' })
    await expect(compose(args(), own)).rejects.toMatchObject({ reason: 'no_recipients' })
    await expect(compose(args({ to: ['not an address'] }))).rejects.toMatchObject({ reason: 'bad_recipient' })
  })

  it('adds the signature between the text and the quote when asked', async () => {
    const { parsed, composed } = await compose(args({ includeSignature: true }))
    expect(composed.signature).toBe('added')
    expect(parsed.text).toMatch(/^Thanks, that works\.\n\n-- \nOwner Person\nExample Ltd\n\nOn Thu/)
    const html = String(parsed.html)
    expect(html).toContain('<div dir="ltr" class="gmail_signature"><div>Owner Person<br>Example Ltd</div></div>')
    expect(html.indexOf('gmail_signature')).toBeLessThan(html.indexOf('gmail_quote'))
  })

  it.each([
    [args({ includeSignature: false }), identity(), 'not_asked'],
    [args({ includeSignature: true }), identity({ signature: null }), 'none_set'],
    [args({ includeSignature: true }), identity({ settingsRead: false, signature: null, from: null }), 'unreadable'],
  ] as const)('reports a reply without a signature', async (a, who, state) => {
    const { parsed, composed } = await compose(a, answered(), who)
    expect(composed.signature).toBe(state)
    expect(parsed.text).not.toContain('-- ')
  })

  it('leaves From to Gmail when the send-as settings could not be read', async () => {
    const { head } = await compose(args(), answered(), identity({ from: null, settingsRead: false }))
    expect(head).not.toMatch(/^From:/m)
  })
})
