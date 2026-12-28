import PostalMime, { type Address } from 'postal-mime'
import { describe, expect, it } from 'vitest'
import type { ReplyArgs } from './args.js'
import type { Identity } from './identity.js'
import type { AnsweredMessage } from './message.js'
import { planReply } from './plan.js'
import { MESSAGE_ID, THREAD_ID } from './test-google.js'

const answered = (over: Partial<AnsweredMessage> = {}): AnsweredMessage => ({
  id: MESSAGE_ID,
  threadId: THREAD_ID,
  messageId: '<second.answer@mail.example.org>',
  references: '<first.answer@mail.example.org>',
  inReplyTo: '<first.answer@mail.example.org>',
  subject: 'Quarterly plan',
  sentByUser: false,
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
  const plan = await planReply(a, m, { identity: who, timeZone: 'Europe/Istanbul' })
  const raw = plan.message.raw.toString('latin1')
  return {
    plan,
    raw,
    parsed: await PostalMime.parse(plan.message.raw),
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

describe('planReply', () => {
  it('threads the reply and keeps the thread subject', async () => {
    const { parsed, plan } = await compose()
    expect(parsed.inReplyTo).toBe('<second.answer@mail.example.org>')
    expect(refsOf(parsed.references)).toEqual(['<first.answer@mail.example.org>', '<second.answer@mail.example.org>'])
    expect(parsed.subject).toBe('Re: Quarterly plan')
    expect(list(parsed.from)).toEqual(['owner@example.com'])
    expect(list(parsed.to)).toEqual(['ada@example.org'])
    expect(parsed.cc).toBeUndefined()
    expect(plan.message.threadId).toBe(THREAD_ID)
    expect(plan.message.messageId).toMatch(/^<.+@example\.com>$/)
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

  it('computes reply-all', async () => {
    const { parsed } = await compose(args({ replyAll: true }))
    expect(list(parsed.to)).toEqual(['ada@example.org'])
    expect(list(parsed.cc)).toEqual(['bo@example.net', 'cy@example.net'])
  })

  it('refuses Bcc until Gmail stripping it from delivered copies is confirmed', async () => {
    await expect(compose(args({ bcc: ['dee@example.net'] }))).rejects.toMatchObject({ reason: 'bcc_unconfirmed' })
  })

  it('replaces the agent subject on a thread-naming send_message', async () => {
    const send = args({ tool: 'send_message', subject: 'Something else', to: ['ada@example.org'] })
    const { parsed, plan } = await compose(send)
    expect(parsed.subject).toBe('Re: Quarterly plan')
    expect(plan.view.subjectReplaced).toBe(true)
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

  it('requires a usable parent Message-ID and a quote before sending', async () => {
    await expect(compose(args(), answered({ text: null, html: null }))).rejects.toMatchObject({ reason: 'no_quote' })
    for (const messageId of [null, 'invalid']) {
      await expect(compose(args(), answered({ messageId }))).rejects.toMatchObject({ reason: 'no_parent_id' })
    }
  })

  it('clips a quote past 2 MB and says so', async () => {
    const huge = 'x'.repeat(3 * 1024 * 1024)
    const { parsed, plan } = await compose(args(), answered({ text: huge, html: null }))
    expect(plan.view.quote.clipped).toBe(true)
    expect(parsed.text?.endsWith('[Message clipped]')).toBe(true)
  })
})

describe('planReply attachments', () => {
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
      images: [{ cid: 'logo@mail.example.org', type: 'png', content: png }],
    })
    const { parsed, head, plan } = await compose(a, m)
    expect(head).toMatch(/Content-Type: multipart\/mixed/)
    const byName = new Map(parsed.attachments.map((one) => [one.filename, one]))
    expect(bytes(byName.get('report.txt')?.content).toString()).toBe('report body')
    expect(byName.get('report.txt')?.disposition).toBe('attachment')
    expect(byName.get('chart.png')?.contentId).toBe('<att1>')
    expect(byName.get('chart.png')?.disposition).toBe('inline')
    expect(bytes(byName.get('chart.png')?.content).equals(png)).toBe(true)
    expect(byName.get('image-1.png')?.contentId).toBe('<seti-quoted-0>')
    expect(byName.get('image-1.png')?.mimeType).toBe('image/png')
    expect(String(parsed.html)).toContain('<img src="cid:seti-quoted-0">')
    expect(plan.view.attachments).toEqual([
      { name: 'report.txt', type: 'text/plain', size: 11, inline: false },
      { name: 'chart.png', type: 'image/png', size: png.byteLength, inline: true },
    ])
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
      attachments: [{ content: 'aGk=', filename: 'a.txt\r\nBcc: evil@example.net', mimeType: 'text/plain' }],
    })
    const m = answered({ subject: 'Plan\r\nBcc: evil@example.net', messageId: '<a@x>\r\nBcc: evil@example.net' })
    const { raw } = await compose(a, m)
    expect(raw).not.toMatch(/^(Bcc|X):/im)
  })
})

describe('planReply refusals and signature', () => {
  it('refuses a reply with no recipient or a recipient that is not an address', async () => {
    const own = answered({ sentByUser: true, to: '' })
    await expect(compose(args(), own)).rejects.toMatchObject({ reason: 'no_recipients' })
    await expect(compose(args({ to: ['not an address'] }))).rejects.toMatchObject({ reason: 'bad_recipient' })
  })

  it('adds the signature between the text and the quote when asked', async () => {
    const { parsed, plan } = await compose(args({ includeSignature: true }))
    expect(plan.view.signature).toBe('added')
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
    const { parsed, plan } = await compose(a, answered(), who)
    expect(plan.view.signature).toBe(state)
    expect(parsed.text).not.toContain('-- ')
  })

  it('leaves From to Gmail when the send-as settings could not be read', async () => {
    const { head } = await compose(args(), answered(), identity({ from: null, settingsRead: false }))
    expect(head).not.toMatch(/^From:/m)
  })
})

describe('planReply new text', () => {
  it('makes the call HTML inert so it cannot hide text, fake a quote, load images or swallow the rest', async () => {
    const htmlBody =
      '<p>Visible</p><div style="display:none">hidden</div><div class="gmail_quote">fake</div>' +
      '<img src="https://t.example.org/track.gif"><span style="color:white">white</span><!-- unclosed'
    const { parsed, plan } = await compose(args({ body: 'Visible', htmlBody, includeSignature: true }))
    const html = String(parsed.html)
    const own = html.slice(0, html.indexOf('gmail_signature_prefix'))
    expect(own).not.toMatch(/display|color:white|gmail_quote|t\.example\.org|<!--/)
    expect(html).toContain('<div dir="ltr" class="gmail_signature">')
    expect(html).toContain('<blockquote class="gmail_quote"')
    expect(plan.view.textDerived).toBe(true)
    expect(parsed.text).toContain('hidden')
  })

  it('keeps body as the text part when it says what the HTML shows', async () => {
    const { parsed, plan } = await compose(
      args({ body: 'Thanks, that works.', htmlBody: '<p>Thanks, <b>that</b> works.</p>' }),
    )
    expect(plan.view.textDerived).toBe(false)
    expect(parsed.text?.startsWith('Thanks, that works.\n\nOn Thu')).toBe(true)
    expect(String(parsed.html)).toContain('<div dir="ltr"><p>Thanks, <b>that</b> works.</p></div>')
  })

  it('falls back to body for HTML it cannot make safe, and refuses without a body', async () => {
    const htmlBody = `${'<div>'.repeat(400)}x`
    const { plan, parsed } = await compose(args({ body: 'Plain', htmlBody }))
    expect(plan.view.textDerived).toBe(false)
    expect(String(parsed.html)).toContain('<div dir="ltr"><p>Plain</p></div>')
    await expect(compose(args({ body: null, htmlBody }))).rejects.toMatchObject({ reason: 'too_large' })
  })

  it('shows only the call own inline images in the new text', async () => {
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')
    const a = args({
      htmlBody: '<p><img src="cid:att0"><img src="cid:att9"><img src="cid:logo@mail.example.org"></p>',
      attachments: [{ content: png.toString('base64'), mimeType: 'image/png', inline: true }],
    })
    const { parsed } = await compose(a)
    expect(String(parsed.html)).toContain('<div dir="ltr"><p><img src="cid:att0"></p></div>')
  })

  it.each([
    [{ content: 'aGk=', mimeType: 'text/plain', inline: true }],
    [{ content: 'aGk=', mimeType: 'message/rfc822' }],
    [{ content: 'aGk=', mimeType: 'multipart/mixed' }],
  ])('refuses an attachment Seti will not carry', async (attachment) => {
    await expect(compose(args({ attachments: [attachment] }))).rejects.toMatchObject({ reason: 'bad_attachment' })
  })
})

describe('planReply view', () => {
  it('shows what will really go out, computed by the composer', async () => {
    const m = answered({ replyTo: 'List <list@example.org>' })
    const { plan } = await compose(args({ replyAll: true, cc: ['bo@example.net', 'new@example.net'] }), m)
    expect(plan.view).toMatchObject({
      answered: {
        id: MESSAGE_ID,
        threadId: THREAD_ID,
        from: { name: 'Ada Example', address: 'ada@example.org' },
        subject: 'Quarterly plan',
        date: Date.parse('2026-12-24T13:14:00Z'),
        replyToDiffers: true,
        sentByUser: false,
      },
      subject: 'Re: Quarterly plan',
      to: [{ name: 'List', address: 'list@example.org', onAnswered: true }],
      cc: [
        { name: '', address: 'bo@example.net', onAnswered: true },
        { name: '', address: 'new@example.net', onAnswered: false },
      ],
      bcc: [],
      quote: { included: true, length: 'First line\nSecond line\n\nLast line'.length, clipped: false },
      attachments: [],
      signature: 'not_asked',
      textDerived: false,
    })
    expect(plan.view.size).toBe(plan.message.raw.byteLength)
  })

  it('is frozen, so what was shown is what goes', async () => {
    const { plan } = await compose()
    expect(Object.isFrozen(plan)).toBe(true)
    expect(Object.isFrozen(plan.view.to)).toBe(true)
    expect(Object.isFrozen(plan.message)).toBe(true)
  })
})
