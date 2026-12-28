import PostalMime from 'postal-mime'
import { beforeEach, describe, expect, it } from 'vitest'
import { gmailSentIn } from '../threads/gmail-send.js'
import { replyArgs } from './args.js'
import {
  checkUnknownSend,
  connectorAnswer,
  prepareReply,
  sendReply,
  type Delivery,
  type ReadOptions,
} from './deliver.js'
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
  message?: typeof MESSAGE
  send?: Answer
  sendAs?: Answer
  thread?: Answer
  search?: Answer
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
    if (url.pathname.endsWith('/users/me/messages')) {
      return routes.search ?? Response.json({ resultSizeEstimate: 0 })
    }
    if (url.pathname.includes('/threads/')) {
      return routes.thread ?? Response.json({ messages: [{ id: MESSAGE_ID, internalDate: '5', labelIds: ['INBOX'] }] })
    }
    return Response.json(routes.message ?? MESSAGE)
  })
}

const options = (fetcher: NonNullable<ReadOptions['fetcher']>, over: Partial<ReadOptions> = {}): ReadOptions => ({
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

/** Plans and sends as PR 3 will: plan first, then send exactly that plan. */
async function deliver(args: ReturnType<typeof reply>, read: ReadOptions): Promise<Delivery> {
  const prepared = await prepareReply(args, read)
  if (!prepared.ok) {
    return { outcome: 'not_sent', reason: prepared.reason }
  }
  return sendReply(prepared.plan, {
    token: read.token,
    ...(read.fetcher === undefined ? {} : { fetcher: read.fetcher }),
  })
}

describe('prepareReply and sendReply', () => {
  it('blocks a sent reply with no parent and a later reply pointing only to that detached send', async () => {
    const sent = { ...MESSAGE, labelIds: ['SENT'] }
    const detached = google({ message: sent })
    expect(await deliver(reply(), options(detached.fetcher))).toMatchObject({
      outcome: 'not_sent',
      reason: 'detached_reply',
    })
    expect(posts(detached.seen)).toHaveLength(0)
    const child = fullMessage(
      {
        mimeType: 'text/plain',
        content: 'Follow-up',
        headers: {
          ...ANSWERED_HEADERS,
          'Message-ID': '<child@example.org>',
          'In-Reply-To': '<first.answer@mail.example.org>',
        },
      },
      { id: SENT_ID, labelIds: ['SENT'] },
    )
    const root = fullMessage(
      { mimeType: 'text/plain', headers: { 'Message-ID': '<original@example.org>' } },
      { id: THREAD_ID },
    )
    const later = google({ message: child, thread: Response.json({ messages: [root, sent, child] }) })
    expect(await deliver(reply({ messageId: SENT_ID }), options(later.fetcher))).toMatchObject({
      outcome: 'not_sent',
      reason: 'detached_reply',
    })
    expect(posts(later.seen)).toHaveLength(0)
    const linked = fullMessage(
      { mimeType: 'text/plain', headers: { ...ANSWERED_HEADERS, References: '<original@example.org>' } },
      { labelIds: ['SENT'] },
    )
    const valid = google({ message: child, thread: Response.json({ messages: [root, linked, child] }) })
    expect(await prepareReply(reply({ messageId: SENT_ID }), options(valid.fetcher))).toMatchObject({ ok: true })
  })

  it('sends the planned message, byte for byte, through the multipart upload', async () => {
    const fake = google()
    const prepared = await prepareReply(reply({ includeSignature: true }), options(fake.fetcher))
    expect(prepared.ok).toBe(true)
    expect(posts(fake.seen)).toHaveLength(0)
    if (!prepared.ok) {
      return
    }
    expect(prepared.plan.view).toMatchObject({
      signature: 'added',
      cc: [{ address: 'bo@example.net' }, { address: 'cy@example.net' }],
    })
    const delivery = await sendReply(prepared.plan, { token: FAKE_TOKEN, fetcher: fake.fetcher })
    expect(delivery).toMatchObject({ outcome: 'sent', id: SENT_ID, threadId: THREAD_ID, view: prepared.plan.view })
    const [send] = posts(fake.seen)
    expect(posts(fake.seen)).toHaveLength(1)
    expect(send?.url).toBe(`https://gmail.googleapis.com${SEND_PATH}?uploadType=multipart`)
    expect(send?.headers.get('content-type')).toMatch(/^multipart\/related; boundary=seti-/)
    expect(send?.body?.toString()).toContain(`{"threadId":"${THREAD_ID}"}`)
    const raw = send === undefined ? Buffer.alloc(0) : uploadedRaw(send)
    expect(raw.equals(prepared.plan.message.raw)).toBe(true)
    const parsed = await PostalMime.parse(raw)
    expect(parsed.inReplyTo).toBe('<first.answer@mail.example.org>')
    expect(parsed.subject).toBe('Re: Quarterly plan')
    expect(fake.seen.every((one) => !one.url.includes(FAKE_TOKEN))).toBe(true)
  })

  it('answers in a shape thread following reads', () => {
    const answer = connectorAnswer({ id: SENT_ID, threadId: THREAD_ID })
    expect(answer.structuredContent).toEqual({ id: SENT_ID, threadId: THREAD_ID })
    const place = gmailSentIn('reply', {}, answer.content[0]?.text ?? '')
    expect(place).toMatchObject({ container: THREAD_ID, thread: THREAD_ID, message: SENT_ID })
  })

  it('resolves a thread-only send_message to one message at plan time, and sends that one', async () => {
    const fake = google()
    const args = replyArgs('send_message', { replyThreadId: THREAD_ID, to: ['ada@example.org'], body: 'Hi' })
    const prepared = args === null ? null : await prepareReply(args, options(fake.fetcher))
    expect(prepared?.ok === true ? prepared.plan.view.answered.id : null).toBe(MESSAGE_ID)
    expect(fake.seen.map((one) => new URL(one.url).pathname.split('/').at(-1))).toEqual([
      THREAD_ID,
      MESSAGE_ID,
      'sendAs',
    ])
    const later = google({ thread: Response.json({ messages: [{ id: '18c0ffee000000ff', internalDate: '9' }] }) })
    if (prepared?.ok === true) {
      await sendReply(prepared.plan, { token: FAKE_TOKEN, fetcher: later.fetcher })
    }
    expect(later.seen.map((one) => one.method)).toEqual(['POST'])
  })

  it('refuses a message from another thread than the one named', async () => {
    const fake = google()
    const args = replyArgs('send_message', {
      replyThreadId: '18c0ffee000000bb',
      replyToMessageId: MESSAGE_ID,
      to: ['ada@example.org'],
    })
    const prepared = args === null ? null : await prepareReply(args, options(fake.fetcher))
    expect(prepared).toEqual({ ok: false, reason: 'not_found' })
  })

  it('plans without the signature, and says so, when the settings cannot be read', async () => {
    const fake = google()
    const prepared = await prepareReply(
      reply({ includeSignature: true }),
      options(fake.fetcher, { canReadSettings: false }),
    )
    expect(prepared.ok ? prepared.plan.view.signature : null).toBe('unreadable')
    expect(fake.seen.some((one) => one.url.includes('/settings/sendAs'))).toBe(false)
    expect(prepared.ok ? prepared.plan.view.cc.length : null).toBe(3)
  })

  it('falls back to the profile when Google refuses the settings', async () => {
    const fake = google({ sendAs: googleError(403, 'ACCESS_TOKEN_SCOPE_INSUFFICIENT') })
    const prepared = await prepareReply(reply({ includeSignature: true }), options(fake.fetcher))
    expect(prepared.ok ? prepared.plan.view.signature : null).toBe('unreadable')
    expect(fake.seen.some((one) => one.url.endsWith('/profile'))).toBe(true)
  })

  it('reports a failed read as a refused plan', async () => {
    const fake = fakeGoogle(() => googleError(404, 'notFound'))
    expect(await prepareReply(reply(), options(fake.fetcher))).toEqual({ ok: false, reason: 'not_found' })
    expect(posts(fake.seen)).toHaveLength(0)
  })
})

describe('sendReply failures', () => {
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
    expect(await deliver(reply(), options(fake.fetcher))).toEqual({ outcome: 'not_sent', reason })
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
    const delivery = await deliver(reply(), options(fake.fetcher))
    expect(delivery).toMatchObject({ outcome: 'unknown', reason, threadId: THREAD_ID })
    expect(delivery.outcome === 'unknown' ? delivery.attemptedAt : 0).toBeGreaterThanOrEqual(before)
    expect(delivery.outcome === 'unknown' ? delivery.messageId : '').toMatch(/^<.+@example\.com>$/)
    expect(posts(fake.seen)).toHaveLength(1)
  })
})

describe('checkUnknownSend', () => {
  const unknown = { messageId: '<reply.one@example.com>' }

  it('finds the reply by its Message-ID across the whole mailbox, even in another thread', async () => {
    const fake = google({ search: Response.json({ messages: [{ id: SENT_ID, threadId: '18c0ffee000000cc' }] }) })
    expect(await checkUnknownSend(FAKE_TOKEN, unknown, fake.fetcher)).toEqual({
      state: 'sent',
      id: SENT_ID,
      threadId: '18c0ffee000000cc',
    })
    const query = new URL(fake.seen[0]?.url ?? 'https://x').searchParams.get('q')
    expect(query).toBe('rfc822msgid:reply.one@example.com')
    expect(posts(fake.seen)).toHaveLength(0)
  })

  it('does not take a manual reply in the same thread for the send', async () => {
    const manual = { id: SENT_ID, internalDate: String(Date.now()), labelIds: ['SENT'] }
    const fake = google({ thread: Response.json({ messages: [manual] }) })
    expect(await checkUnknownSend(FAKE_TOKEN, unknown, fake.fetcher)).toEqual({ state: 'not_seen' })
    expect(fake.seen.some((one) => one.url.includes('/threads/'))).toBe(false)
  })

  it('says unreachable when Gmail cannot be asked, and refuses an id it cannot search for', async () => {
    const fake = google({ search: connectFailure('ECONNREFUSED') })
    expect(await checkUnknownSend(FAKE_TOKEN, unknown, fake.fetcher)).toEqual({ state: 'unreachable' })
    const none = google()
    expect(await checkUnknownSend(FAKE_TOKEN, { messageId: '<a b@x>' }, none.fetcher)).toEqual({ state: 'not_seen' })
    expect(none.seen).toHaveLength(0)
  })
})
