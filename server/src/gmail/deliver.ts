import { randomUUID } from 'node:crypto'
import { isRecord, type MailSendReason } from '@seti/shared'
import type { Fetch } from '../mcp-oauth.js'
import type { ReplyArgs } from './args.js'
import { composeReply, type ComposedReply } from './compose.js'
import { ask, bearer, jsonOf, Unreachable } from './http.js'
import { identityOf, type SignatureState } from './identity.js'
import { MailFailure, newestInThread, readAnswered, refusalReason } from './message.js'

const SEND_URL = 'https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/send?uploadType=multipart'
/** The send uploads up to 35 MB, so it gets longer than the 15 seconds a read gets. */
const SEND_MS = 60_000
const MAX_ANSWER = 64 * 1024
const GMAIL_ID = /^[0-9a-f]{8,32}$/i
/** Request failures that mean the request never reached Google: name lookup, connect, TLS. */
const BEFORE_WRITE =
  /^(?:ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|UND_ERR_CONNECT_TIMEOUT|CERT_|ERR_TLS_|UNABLE_TO_VERIFY|DEPTH_ZERO|SELF_SIGNED)/

/** What can be said of a composed reply without its content, for the result and the audit. */
interface ReplySummary {
  to: number
  cc: number
  bcc: number
  attachments: number
  size: number
  quoted: boolean
  clipped: boolean
  signature: SignatureState
  subjectReplaced: boolean
}

/**
 * A delivery's outcome. `sent`: Gmail took it. `not_sent`: Seti or Gmail refused it before
 * sending, so nothing went out. `unknown`: the request reached Gmail but no answer said whether
 * it sent; Seti never sends again, and `checkUnknownSend` tells the caller what the thread shows.
 */
export type Delivery =
  | { outcome: 'sent'; id: string; threadId: string; summary: ReplySummary }
  | { outcome: 'not_sent'; reason: MailSendReason }
  | {
      outcome: 'unknown'
      reason: 'timeout' | 'network' | 'server_error' | 'unreadable_answer'
      threadId: string
      messageId: string
      attemptedAt: number
      summary: ReplySummary
    }

export interface DeliverOptions {
  /** The Gmail sign-in's access token, from the control plane's own token store. */
  token: string
  /** A key for the account, under which its addresses and signature are cached briefly. */
  account: string
  /** Whether the sign-in's scopes cover the send-as settings, as the readiness check found. */
  canReadSettings: boolean
  timeZone: string
  fetcher?: Fetch
}

const summaryOf = (composed: ComposedReply): ReplySummary => ({
  to: composed.recipients.to.length,
  cc: composed.recipients.cc.length,
  bcc: composed.recipients.bcc.length,
  attachments: composed.attachments,
  size: composed.raw.byteLength,
  quoted: composed.quoted,
  clipped: composed.clipped,
  signature: composed.signature,
  subjectReplaced: composed.subjectReplaced,
})

function errorCodes(why: unknown): string[] {
  const cause = isRecord(why) && 'cause' in why ? why.cause : why
  const nested = isRecord(cause) && Array.isArray(cause.errors) ? (cause.errors as unknown[]) : []
  return [cause, ...nested].flatMap((one) => (isRecord(one) && typeof one.code === 'string' ? [one.code] : []))
}

/** Whether a failed request certainly never reached Google, so nothing can have been sent. */
function neverWritten(why: unknown): boolean {
  if (isRecord(why) && why.name === 'TimeoutError') {
    return false
  }
  const codes = errorCodes(why)
  return codes.length > 0 && codes.every((code) => BEFORE_WRITE.test(code))
}

/** The upload body: the thread id as JSON, then the raw message, as Gmail's upload takes them. */
function uploadBody(composed: ComposedReply): { body: Buffer; boundary: string } {
  let boundary = `seti-${randomUUID()}`
  while (composed.raw.includes(boundary)) {
    boundary = `seti-${randomUUID()}`
  }
  const head =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify({ threadId: composed.threadId })}\r\n` +
    `--${boundary}\r\nContent-Type: message/rfc822\r\n\r\n`
  const body = Buffer.concat([Buffer.from(head), composed.raw, Buffer.from(`\r\n--${boundary}--\r\n`)])
  return { body, boundary }
}

/** One `users.messages.send`, made once and never repeated, whatever happens to it. */
async function send(token: string, composed: ComposedReply, fetcher: Fetch): Promise<Delivery> {
  const summary = summaryOf(composed)
  const { body, boundary } = uploadBody(composed)
  const attemptedAt = Date.now()
  const unknown = (reason: 'timeout' | 'network' | 'server_error' | 'unreadable_answer'): Delivery => ({
    outcome: 'unknown',
    reason,
    threadId: composed.threadId,
    messageId: composed.messageId,
    attemptedAt,
    summary,
  })
  let res: Response
  try {
    const headers = { ...bearer(token), 'content-type': `multipart/related; boundary=${boundary}` }
    res = await ask(fetcher, SEND_URL, { method: 'POST', headers, body }, SEND_MS)
  } catch (e) {
    const why = e instanceof Unreachable ? e.why : e
    if (neverWritten(why)) {
      return { outcome: 'not_sent', reason: 'network' }
    }
    return unknown(isRecord(why) && why.name === 'TimeoutError' ? 'timeout' : 'network')
  }
  const answer = await jsonOf(res, MAX_ANSWER)
  if (res.status >= 500) {
    return unknown('server_error')
  }
  if (!res.ok) {
    return { outcome: 'not_sent', reason: refusalReason(res.status, answer) }
  }
  const id = typeof answer.id === 'string' ? answer.id : ''
  const threadId = typeof answer.threadId === 'string' ? answer.threadId : ''
  if (!GMAIL_ID.test(id) || !GMAIL_ID.test(threadId)) {
    return unknown('unreadable_answer')
  }
  return { outcome: 'sent', id, threadId, summary }
}

/** Reads the answered message and the user's identity, composes the reply and checks it. */
async function compose(args: ReplyArgs, options: DeliverOptions, fetcher: Fetch): Promise<ComposedReply> {
  const { token } = options
  const id = args.messageId ?? (args.threadId === null ? null : await newestInThread(token, args.threadId, fetcher))
  if (id === null) {
    throw new MailFailure('not_found')
  }
  const answered = await readAnswered(token, id, fetcher)
  if (args.threadId !== null && answered.threadId !== args.threadId) {
    throw new MailFailure('not_found')
  }
  const identity = await identityOf(options.account, token, options.canReadSettings, fetcher)
  return composeReply({ answered, args, identity, timeZone: options.timeZone })
}

/**
 * Sends a threaded reply through the Gmail REST API, from the control plane only: reads the
 * answered message (by id, or the newest of the named thread), composes the reply and sends it
 * once with its thread id. Nothing is ever retried, so a reply goes out at most once.
 */
export async function deliverReply(args: ReplyArgs, options: DeliverOptions): Promise<Delivery> {
  const fetcher = options.fetcher ?? fetch
  let composed: ComposedReply
  try {
    composed = await compose(args, options, fetcher)
  } catch (e) {
    if (e instanceof MailFailure) {
      return { outcome: 'not_sent', reason: e.reason }
    }
    throw new Error(
      `Seti could not compose the Gmail reply; nothing was sent (${e instanceof Error ? e.name : typeof e})`,
    )
  }
  return send(options.token, composed, fetcher)
}

/** The MCP tool result the connector gives for a sent message, so thread following reads it. */
export function connectorAnswer(sent: { id: string; threadId: string }) {
  const message = { id: sent.id, threadId: sent.threadId }
  return { content: [{ type: 'text' as const, text: JSON.stringify(message) }], structuredContent: message }
}

/** What the thread shows after an unknown outcome. */
export type UnknownCheck =
  | { state: 'sent'; id: string }
  | { state: 'probably_sent'; id: string }
  | { state: 'not_seen' }
  | { state: 'unreachable' }

/** Gmail's clock and Seti's may differ; a sent message this much older still counts. */
const CLOCK_SKEW_MS = 10_000

const header = (message: Record<string, unknown>, name: string) => {
  const payload = isRecord(message.payload) ? message.payload : {}
  const headers = Array.isArray(payload.headers) ? (payload.headers as unknown[]) : []
  const found = headers.find((one) => isRecord(one) && String(one.name).toLowerCase() === name)
  return isRecord(found) && typeof found.value === 'string' ? found.value.trim() : ''
}

/**
 * Looks in the thread, once, for the reply an unknown outcome may have sent: a SENT message with
 * the reply's Message-ID is `sent`; another SENT message newer than the attempt is
 * `probably_sent`. Reads only; it never sends.
 */
export async function checkUnknownSend(
  token: string,
  unknown: { threadId: string; messageId: string; attemptedAt: number },
  fetcher: Fetch = fetch,
): Promise<UnknownCheck> {
  if (!GMAIL_ID.test(unknown.threadId)) {
    return { state: 'not_seen' }
  }
  const url = `https://gmail.googleapis.com/gmail/v1/users/me/threads/${unknown.threadId}?format=metadata&metadataHeaders=Message-ID`
  let thread: Record<string, unknown>
  try {
    const res = await ask(fetcher, url, { headers: bearer(token) })
    if (!res.ok) {
      await res.body?.cancel()
      return { state: 'unreachable' }
    }
    thread = await jsonOf(res, 2 * 1024 * 1024)
  } catch {
    return { state: 'unreachable' }
  }
  const sent = (Array.isArray(thread.messages) ? (thread.messages as unknown[]) : [])
    .filter(isRecord)
    .filter((one) => Array.isArray(one.labelIds) && one.labelIds.includes('SENT') && typeof one.id === 'string')
  const same = sent.find((one) => header(one, 'message-id') === unknown.messageId)
  if (same !== undefined) {
    return { state: 'sent', id: String(same.id) }
  }
  const newer = sent.find((one) => Number(one.internalDate) >= unknown.attemptedAt - CLOCK_SKEW_MS)
  return newer === undefined ? { state: 'not_seen' } : { state: 'probably_sent', id: String(newer.id) }
}
