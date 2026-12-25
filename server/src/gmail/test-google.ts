import type { Fetch } from '../mcp-oauth.js'

/** A fake access token in Google's shape, for tests only. */
export const FAKE_TOKEN = ['ya29', 'fake-access-for-mail-tests-only'].join('.')
export const MESSAGE_ID = '18c0ffee00000001'
export const THREAD_ID = '18c0ffee000000aa'
export const SENT_ID = '18c0ffee00000002'

export interface Seen {
  url: string
  method: string
  headers: Headers
  body: Buffer | null
}

type Answer = Response | Error
type Route = (url: URL, seen: Seen) => Answer | Promise<Answer>

/** A fake Google at the server's fetch: each request is recorded, then answered by `route`. */
export function fakeGoogle(route: Route): { fetcher: Fetch; seen: Seen[] } {
  const seen: Seen[] = []
  const fetcher = async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    const body = init.body instanceof Uint8Array ? Buffer.from(init.body) : null
    const one = { url: url.toString(), method: init.method ?? 'GET', headers: new Headers(init.headers), body }
    seen.push(one)
    const answer = await route(url, one)
    if (answer instanceof Error) {
      throw answer
    }
    return answer
  }
  return { fetcher, seen }
}

/** A Google JSON error answer with the given reason. */
export const googleError = (status: number, reason: string) =>
  Response.json({ error: { code: status, message: 'Refused for a test', details: [{ reason }] } }, { status })

/** The failure fetch gives for a request that could not connect. */
export const connectFailure = (code: string) =>
  new TypeError('fetch failed', { cause: Object.assign(new Error(code), { code }) })

/** One part of a Gmail `format=full` payload. */
export interface FakePart {
  mimeType: string
  headers?: Record<string, string>
  filename?: string
  /** Inline content; bytes are sent as they are, a string as UTF-8. */
  content?: string | Buffer
  attachmentId?: string
  parts?: FakePart[]
}

function payloadOf(part: FakePart): Record<string, unknown> {
  const headers = Object.entries(part.headers ?? {}).map(([name, value]) => ({ name, value }))
  const content = part.content === undefined ? null : Buffer.from(part.content)
  return {
    mimeType: part.mimeType,
    filename: part.filename ?? '',
    headers,
    body: {
      size: content?.byteLength ?? 0,
      ...(content === null ? {} : { data: content.toString('base64url') }),
      ...(part.attachmentId === undefined ? {} : { attachmentId: part.attachmentId }),
    },
    ...(part.parts === undefined ? {} : { parts: part.parts.map(payloadOf) }),
  }
}

/** A message as `users.messages.get?format=full` returns it. */
export function fullMessage(
  root: FakePart,
  extra: { id?: string; threadId?: string; internalDate?: string; labelIds?: string[] } = {},
) {
  return {
    id: extra.id ?? MESSAGE_ID,
    threadId: extra.threadId ?? THREAD_ID,
    labelIds: extra.labelIds ?? ['INBOX'],
    internalDate: extra.internalDate ?? '1798110000000',
    payload: payloadOf(root),
  }
}

/** The usual headers of an answered message, all fictional. */
export const ANSWERED_HEADERS: Record<string, string> = {
  'Message-ID': '<first.answer@mail.example.org>',
  Subject: 'Quarterly plan',
  From: 'Ada Example <ada@example.org>',
  To: 'Owner Person <owner@example.com>, Bo Example <bo@example.net>',
  Cc: 'Cy Example <cy@example.net>',
  Date: 'Thu, 24 Dec 2026 13:14:00 +0000',
}
