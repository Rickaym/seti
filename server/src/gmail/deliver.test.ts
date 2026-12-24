import PostalMime from 'postal-mime'
import { beforeEach, describe, expect, it } from 'vitest'
import { gmailSentIn } from '../threads/gmail-send.js'
import { replyArgs } from './args.js'
import { checkUnknownSend, connectorAnswer, deliverReply, type DeliverOptions } from './deliver.js'
import { forgetIdentities } from './identity.js'
import {
  ANSWERED_HEADERS,
  FAKE_TOKEN,
  MESSAGE_ID,
  SENT_ID,
  THREAD_ID,
  connectFailure,
  fakeGoogle,
  fullMessage,
  googleError,
  type Seen,
} from './test-google.js'

type Answer = Response | Error

const SEND_PATH = '/upload/gmail/v1/users/me/messages/send'
const ALIASES = {
  sendAs: [
    { sendAsEmail: 'owner@example.com', displayName: 'Owner Person', isDefault: true, signature: '<b>Owner</b>' },
    { sendAsEmail: 'owner.alias@example.com', displayName: 'Owner', isDefault: false },
  ],
}
const MESSAGE = fullMessage({
  mimeType: 'multipart/alternative',
  headers: { ...ANSWERED_HEADERS, Cc: 'owner.alias@example.com, Cy Example <cy@example.net>' },
  parts: [
    { mimeType: 'text/plain', headers: { 'Content-Type': 'text/plain; charset=UTF-8' }, content: 'Original' },
    { mimeType: 'text/html', headers: { 'Content-Type': 'text/html; charset=UTF-8' }, content: '<p>Original</p>' },
  ],
})

interface Routes {
  send?: Answer
  sendAs?: Answer
  thread?: Answer
}

function google(routes: Routes = {}) {
  return fakeGoogle((url) => {
    if (url.pathname === SEND_PATH) {
      return routes.send ?? Response.json({ id: SENT_ID, threadId: THREAD_ID, labelIds: ['SENT'] })
    }
    if (url.pathname.endsWith('/settings/sendAs')) {
      return routes.sendAs ?? Response.json(ALIASES)
    }
    if (url.pathname.endsWith('/profile')) {
      return Response.json({ emailAddress: 'owner@example.com' })
    }
    if (url.pathname.includes('/threads/')) {
      return routes.thread ?? Response.json({ messages: [{ id: MESSAGE_ID, internalDate: '5', labelIds: ['INBOX'] }] })
    }
    return Response.json(MESSAGE)
  })
}

const options = (
  fetcher: NonNullable<DeliverOptions['fetcher']>,
  over: Partial<DeliverOptions> = {},
): DeliverOptions => ({
  token: FAKE_TOKEN,
  account: 'gmail|test',
  canReadSettings: true,
  timeZone: 'UTC',
  fetcher,
  ...over,
})

const reply = (input: Record<string, unknown> = {}) => {
  const args = replyArgs('reply', { messageId: MESSAGE_ID, body: 'Thanks', replyAll: true, ...input })
  if (args === null) {
    throw new Error('test arguments do not parse')
  }
  return args
}

const posts = (seen: Seen[]) => seen.filter((one) => one.method === 'POST')

/** The raw message inside the multipart upload Seti sent. */
function uploadedRaw(seen: Seen): Buffer {
  const body = seen.body ?? Buffer.alloc(0)
  const boundary = /boundary=(\S+)/.exec(seen.headers.get('content-type') ?? '')?.[1] ?? ''
  const start = body.indexOf('Content-Type: message/rfc822\r\n\r\n') + 'Content-Type: message/rfc822\r\n\r\n'.length
  return body.subarray(start, body.lastIndexOf(`\r\n--${boundary}--`))
}

beforeEach(forgetIdentities)

describe('deliverReply', () => {
  it('sends one threaded reply through the multipart upload and answers as the connector does', async () => {
    const fake = google()
    const delivery = await deliverReply(reply({ includeSignature: true }), options(fake.fetcher))
    expect(delivery).toMatchObject({ outcome: 'sent', id: SENT_ID, threadId: THREAD_ID })
    expect(delivery.outcome === 'sent' ? delivery.summary : null).toEqual({
      to: 1,
      cc: 2,
      bcc: 0,
      attachments: 0,
      size: expect.any(Number) as number,
      quoted: true,
      clipped: false,
      signature: 'added',
      subjectReplaced: false,
    })
    const [send] = posts(fake.seen)
    expect(posts(fake.seen)).toHaveLength(1)
    expect(send?.url).toBe(`https://gmail.googleapis.com${SEND_PATH}?uploadType=multipart`)
    expect(send?.headers.get('content-type')).toMatch(/^multipart\/related; boundary=seti-/)
    expect(send?.body?.toString()).toContain(`{"threadId":"${THREAD_ID}"}`)
    const parsed = await PostalMime.parse(send === undefined ? Buffer.alloc(0) : uploadedRaw(send))
    expect(parsed.inReplyTo).toBe('<first.answer@mail.example.org>')
    expect(parsed.subject).toBe('Re: Quarterly plan')
    expect(parsed.cc).toMatchObject([{ address: 'bo@example.net' }, { address: 'cy@example.net' }])
    expect(fake.seen.every((one) => !one.url.includes(FAKE_TOKEN))).toBe(true)
  })

  it('answers in a shape thread following reads', () => {
    const answer = connectorAnswer({ id: SENT_ID, threadId: THREAD_ID })
    expect(answer.structuredContent).toEqual({ id: SENT_ID, threadId: THREAD_ID })
    const place = gmailSentIn('reply', {}, answer.content[0]?.text ?? '')
    expect(place).toMatchObject({ container: THREAD_ID, thread: THREAD_ID, message: SENT_ID })
  })

  it('answers the newest message when a send_message names only the thread', async () => {
    const fake = google()
    const args = replyArgs('send_message', { replyThreadId: THREAD_ID, to: ['ada@example.org'], body: 'Hi' })
    expect(args).not.toBeNull()
    const delivery = args === null ? null : await deliverReply(args, options(fake.fetcher))
    expect(delivery?.outcome).toBe('sent')
    expect(fake.seen[0]?.url).toContain(`/threads/${THREAD_ID}?format=metadata`)
    expect(fake.seen[1]?.url).toContain(`/messages/${MESSAGE_ID}?format=full`)
  })

  it('refuses a message from another thread than the one named', async () => {
    const fake = google()
    const args = replyArgs('send_message', {
      replyThreadId: '18c0ffee000000bb',
      replyToMessageId: MESSAGE_ID,
      to: ['ada@example.org'],
    })
    const delivery = args === null ? null : await deliverReply(args, options(fake.fetcher))
    expect(delivery).toEqual({ outcome: 'not_sent', reason: 'not_found' })
    expect(posts(fake.seen)).toHaveLength(0)
  })

  it('sends without the signature, and says so, when the settings cannot be read', async () => {
    const fake = google()
    const delivery = await deliverReply(
      reply({ includeSignature: true }),
      options(fake.fetcher, { canReadSettings: false }),
    )
    expect(delivery.outcome === 'sent' ? delivery.summary.signature : null).toBe('unreadable')
    expect(fake.seen.some((one) => one.url.includes('/settings/sendAs'))).toBe(false)
    expect(delivery.outcome === 'sent' ? delivery.summary.cc : null).toBe(3)
  })

  it('falls back to the profile when Google refuses the settings', async () => {
    const fake = google({ sendAs: googleError(403, 'ACCESS_TOKEN_SCOPE_INSUFFICIENT') })
    const delivery = await deliverReply(reply({ includeSignature: true }), options(fake.fetcher))
    expect(delivery.outcome === 'sent' ? delivery.summary.signature : null).toBe('unreadable')
    expect(fake.seen.some((one) => one.url.endsWith('/profile'))).toBe(true)
  })

  it('reports a failed read as not sent and sends nothing', async () => {
    const fake = fakeGoogle(() => googleError(404, 'notFound'))
    expect(await deliverReply(reply(), options(fake.fetcher))).toEqual({ outcome: 'not_sent', reason: 'not_found' })
    expect(posts(fake.seen)).toHaveLength(0)
  })
})

describe('deliverReply failures', () => {
  it.each([
    [googleError(400, 'invalidArgument'), 'rejected'],
    [googleError(401, 'authError'), 'token_refused'],
    [googleError(403, 'ACCESS_TOKEN_SCOPE_INSUFFICIENT'), 'scope_missing'],
    [googleError(403, 'SERVICE_DISABLED'), 'api_disabled'],
    [googleError(429, 'rateLimitExceeded'), 'rate_limited'],
    [googleError(413, 'uploadTooLarge'), 'too_large'],
    [connectFailure('ECONNREFUSED'), 'network'],
    [connectFailure('ENOTFOUND'), 'network'],
  ] as const)('maps a refusal to a plain reason with nothing sent', async (answer, reason) => {
    const fake = google({ send: answer })
    expect(await deliverReply(reply(), options(fake.fetcher))).toEqual({ outcome: 'not_sent', reason })
    expect(posts(fake.seen)).toHaveLength(1)
  })

  it.each([
    [new DOMException('The operation was aborted due to timeout', 'TimeoutError'), 'timeout'],
    [connectFailure('ECONNRESET'), 'network'],
    [googleError(500, 'backendError'), 'server_error'],
    [googleError(503, 'backendError'), 'server_error'],
    [new Response('<html>ok</html>', { status: 200 }), 'unreadable_answer'],
  ] as const)('reports an outcome it cannot know as unknown and never sends again', async (answer, reason) => {
    const fake = google({ send: answer })
    const before = Date.now()
    const delivery = await deliverReply(reply(), options(fake.fetcher))
    expect(delivery).toMatchObject({ outcome: 'unknown', reason, threadId: THREAD_ID })
    expect(delivery.outcome === 'unknown' ? delivery.attemptedAt : 0).toBeGreaterThanOrEqual(before)
    expect(posts(fake.seen)).toHaveLength(1)
  })
})

describe('checkUnknownSend', () => {
  const unknown = { threadId: THREAD_ID, messageId: '<reply.one@example.com>', attemptedAt: 1_000_000 }
  const thread = (messages: unknown[]) => google({ thread: Response.json({ messages }) })
  const sent = (id: string, internalDate: number, messageId: string) => ({
    id,
    internalDate: String(internalDate),
    labelIds: ['SENT'],
    payload: { headers: [{ name: 'Message-ID', value: messageId }] },
  })

  it('finds the reply by its Message-ID', async () => {
    const fake = thread([sent(SENT_ID, 1, '<reply.one@example.com>')])
    expect(await checkUnknownSend(FAKE_TOKEN, unknown, fake.fetcher)).toEqual({ state: 'sent', id: SENT_ID })
    expect(posts(fake.seen)).toHaveLength(0)
  })

  it('takes a newer sent message as probably the reply, and an older one as not', async () => {
    const newer = thread([sent(SENT_ID, 1_000_500, '<gmail.own@mail.gmail.com>')])
    expect(await checkUnknownSend(FAKE_TOKEN, unknown, newer.fetcher)).toEqual({ state: 'probably_sent', id: SENT_ID })
    const older = thread([sent(SENT_ID, 1, '<gmail.own@mail.gmail.com>')])
    expect(await checkUnknownSend(FAKE_TOKEN, unknown, older.fetcher)).toEqual({ state: 'not_seen' })
  })

  it('says unreachable when the thread cannot be read', async () => {
    const fake = google({ thread: connectFailure('ECONNREFUSED') })
    expect(await checkUnknownSend(FAKE_TOKEN, unknown, fake.fetcher)).toEqual({ state: 'unreachable' })
  })
})
