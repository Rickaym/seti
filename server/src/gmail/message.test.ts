import { describe, expect, it } from 'vitest'
import { newestInThread, rasterType, readAnswered } from './message.js'
import {
  ANSWERED_HEADERS,
  FAKE_TOKEN,
  MESSAGE_ID,
  THREAD_ID,
  connectFailure,
  fakeGoogle,
  fullMessage,
  googleError,
  type FakePart,
} from './test-google.js'

const MESSAGE_URL = `https://gmail.googleapis.com/gmail/v1/users/me/messages/${MESSAGE_ID}`
const text = (content: string | Buffer, charset = 'UTF-8'): FakePart => ({
  mimeType: 'text/plain',
  headers: { 'Content-Type': `text/plain; charset="${charset}"` },
  content,
})
const html = (content: string): FakePart => ({
  mimeType: 'text/html',
  headers: { 'Content-Type': 'text/html; charset=UTF-8' },
  content,
})

function serving(root: FakePart, extra: Record<string, Response> = {}) {
  return fakeGoogle((url) => {
    const path = url.pathname
    const found = Object.entries(extra).find(([suffix]) => path.endsWith(suffix))
    return found?.[1] ?? Response.json(fullMessage({ ...root, headers: { ...ANSWERED_HEADERS, ...root.headers } }))
  })
}

describe('readAnswered', () => {
  it('reads the RFC 5322 headers and both bodies of a multipart message', async () => {
    const root: FakePart = {
      mimeType: 'multipart/mixed',
      parts: [
        { mimeType: 'multipart/alternative', parts: [text('Plain body'), html('<p>Rich body</p>')] },
        { mimeType: 'application/pdf', filename: 'a.pdf', attachmentId: 'ATT1' },
        { mimeType: 'message/rfc822', parts: [text('forwarded, never quoted')] },
      ],
    }
    const google = serving(root)
    const message = await readAnswered(FAKE_TOKEN, MESSAGE_ID, google.fetcher)
    expect(message).toMatchObject({
      id: MESSAGE_ID,
      threadId: THREAD_ID,
      messageId: '<first.answer@mail.example.org>',
      subject: 'Quarterly plan',
      from: 'Ada Example <ada@example.org>',
      cc: 'Cy Example <cy@example.net>',
      references: null,
      text: 'Plain body',
      html: '<p>Rich body</p>',
      images: [],
    })
    expect(google.seen).toHaveLength(1)
    expect(google.seen[0]?.url).toBe(`${MESSAGE_URL}?format=full`)
    expect(google.seen[0]?.headers.get('authorization')).toBe(`Bearer ${FAKE_TOKEN}`)
  })

  it('knows the user own message by its SENT label, not its From', async () => {
    const root = { ...text('b'), headers: { From: 'Owner <owner@example.com>' } }
    const message = fullMessage({ ...root, headers: { ...ANSWERED_HEADERS, ...root.headers } })
    const inbox = await readAnswered(FAKE_TOKEN, MESSAGE_ID, fakeGoogle(() => Response.json(message)).fetcher)
    expect(inbox.sentByUser).toBe(false)
    const sent = fakeGoogle(() => Response.json({ ...message, labelIds: ['SENT'] }))
    expect((await readAnswered(FAKE_TOKEN, MESSAGE_ID, sent.fetcher)).sentByUser).toBe(true)
  })

  it('reads an HTML-only and a plain-only message', async () => {
    const onlyHtml = await readAnswered(FAKE_TOKEN, MESSAGE_ID, serving(html('<b>x</b>')).fetcher)
    expect([onlyHtml.text, onlyHtml.html]).toEqual([null, '<b>x</b>'])
    const onlyText = await readAnswered(FAKE_TOKEN, MESSAGE_ID, serving(text('y')).fetcher)
    expect([onlyText.text, onlyText.html]).toEqual(['y', null])
  })

  it('decodes a body in its declared charset, and UTF-8 that a label calls something else', async () => {
    const turkish = Buffer.from([0xde, 0x69, 0x72, 0x6b, 0x65, 0x74, 0x20, 0xfd, 0xf0])
    const latin = await readAnswered(FAKE_TOKEN, MESSAGE_ID, serving(text(turkish, 'windows-1254')).fetcher)
    expect(latin.text).toBe('\u015eirket \u0131\u011f')
    const mislabelled = await readAnswered(FAKE_TOKEN, MESSAGE_ID, serving(text('\u015eirket', 'iso-8859-9')).fetcher)
    expect(mislabelled.text).toBe('\u015eirket')
    const unknown = await readAnswered(FAKE_TOKEN, MESSAGE_ID, serving(text('plain', 'x-not-a-charset')).fetcher)
    expect(unknown.text).toBe('plain')
  })

  it('decodes encoded words Gmail left in a header', async () => {
    const root = { ...text('b'), headers: { Subject: '=?UTF-8?B?xZ5pcmtldA==?= =?ISO-8859-9?Q?_g=FCndemi?=' } }
    const message = await readAnswered(FAKE_TOKEN, MESSAGE_ID, serving(root).fetcher)
    expect(message.subject).toBe('\u015eirket g\u00fcndemi')
  })

  it('fetches the raster images the HTML shows, and no others', async () => {
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>x</script></svg>')
    const root: FakePart = {
      mimeType: 'multipart/related',
      parts: [
        html('<img src="cid:logo@mail.example.org"><img src="cid:vector@x">'),
        {
          mimeType: 'image/png',
          filename: 'logo.png',
          headers: { 'Content-ID': '<logo@mail.example.org>' },
          attachmentId: 'IMG1',
        },
        {
          mimeType: 'image/png',
          filename: 'unused.png',
          headers: { 'Content-ID': '<unused@x>' },
          attachmentId: 'IMG2',
        },
        {
          mimeType: 'image/png',
          filename: 'looks-like.png',
          headers: { 'Content-ID': '<vector@x>' },
          attachmentId: 'IMG3',
        },
      ],
    }
    const google = serving(root, {
      '/attachments/IMG1': Response.json({ data: png.toString('base64url') }),
      '/attachments/IMG3': Response.json({ data: svg.toString('base64url') }),
    })
    const message = await readAnswered(FAKE_TOKEN, MESSAGE_ID, google.fetcher)
    expect(message.images).toEqual([{ cid: 'logo@mail.example.org', type: 'png', content: png }])
    expect(google.seen.map((one) => new URL(one.url).pathname.split('/').at(-1))).toEqual([MESSAGE_ID, 'IMG1', 'IMG3'])
  })

  it.each([
    [googleError(404, 'notFound'), 'not_found'],
    [googleError(401, 'authError'), 'token_refused'],
    [googleError(403, 'SERVICE_DISABLED'), 'api_disabled'],
    [googleError(403, 'ACCESS_TOKEN_SCOPE_INSUFFICIENT'), 'scope_missing'],
    [googleError(429, 'rateLimitExceeded'), 'rate_limited'],
    [googleError(500, 'backendError'), 'server_error'],
    [new Response('not json', { status: 200 }), 'unreadable_answer'],
    [connectFailure('ECONNREFUSED'), 'network'],
  ] as const)('names a failed read in plain words', async (answer, reason) => {
    const google = fakeGoogle(() => answer)
    await expect(readAnswered(FAKE_TOKEN, MESSAGE_ID, google.fetcher)).rejects.toMatchObject({ reason })
  })

  it('refuses an id that is not Gmail own without asking Google', async () => {
    const google = fakeGoogle(() => Response.json({}))
    await expect(readAnswered(FAKE_TOKEN, '../profile', google.fetcher)).rejects.toMatchObject({ reason: 'not_found' })
    expect(google.seen).toHaveLength(0)
  })
})

describe('newestInThread', () => {
  it('picks the newest message that is not a draft', async () => {
    const messages = [
      { id: '18c0ffee00000010', internalDate: '100', labelIds: ['INBOX'] },
      { id: '18c0ffee00000030', internalDate: '300', labelIds: ['DRAFT'] },
      { id: '18c0ffee00000020', internalDate: '200', labelIds: ['SENT'] },
    ]
    const google = fakeGoogle(() => Response.json({ id: THREAD_ID, messages }))
    expect(await newestInThread(FAKE_TOKEN, THREAD_ID, google.fetcher)).toBe('18c0ffee00000020')
    expect(google.seen[0]?.url).toContain(`/threads/${THREAD_ID}?format=metadata`)
  })

  it('says not found for a thread with only drafts', async () => {
    const google = fakeGoogle(() => Response.json({ messages: [{ id: '18c0ffee00000030', labelIds: ['DRAFT'] }] }))
    await expect(newestInThread(FAKE_TOKEN, THREAD_ID, google.fetcher)).rejects.toMatchObject({ reason: 'not_found' })
  })
})

describe('rasterType', () => {
  it.each([
    ['89504e470d0a1a0a00', 'png'],
    ['ffd8ffe000', 'jpeg'],
    ['474946383961', 'gif'],
    ['524946460000000057454250', 'webp'],
    ['3c73766720', null],
    ['', null],
  ])('reads %s as %s', (hex, type) => {
    expect(rasterType(Buffer.from(hex, 'hex'))).toBe(type)
  })
})
