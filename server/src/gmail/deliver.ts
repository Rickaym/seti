import { randomUUID } from 'node:crypto'
import { isRecord, type MailSendReason } from '@seti/shared'
import type { Fetch } from '../mcp-oauth.js'
import type { ReplyArgs } from './args.js'
import { ask, bearer, jsonOf, Unreachable } from './http.js'
import { identityOf } from './identity.js'
import { MailFailure, newestInThread, readAnswered, refusalReason, verifySentChain } from './message.js'
import { planReply, type PlannedMessage, type ReplyPlan, type ReplyView } from './plan.js'

const API = 'https://gmail.googleapis.com/gmail/v1/users/me'
const SEND_URL = 'https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/send?uploadType=multipart'
/** The send uploads up to 35 MB, so it gets longer than the 15 seconds a read gets. */
const SEND_MS = 60_000
const MAX_ANSWER = 64 * 1024
const GMAIL_ID = /^[0-9a-f]{8,32}$/i
const MESSAGE_ID = /^<[!#-;=?-~]{1,995}>$/
/** Request failures that mean the request never reached Google: name lookup, connect, TLS. */
const BEFORE_WRITE =
  /^(?:ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|UND_ERR_CONNECT_TIMEOUT|CERT_|ERR_TLS_|UNABLE_TO_VERIFY|DEPTH_ZERO|SELF_SIGNED)/

type UnknownReason = 'timeout' | 'network' | 'server_error' | 'unreadable_answer'

/**
 * A send's outcome. `sent`: Gmail took it. `not_sent`: Gmail refused it or the request never
 * reached Google, so nothing went out. `unknown`: the request reached Gmail but no answer said
 * whether it sent; Seti never sends again, and `checkUnknownSend` looks the reply up.
 */
export type Delivery =
  | { outcome: 'sent'; id: string; threadId: string; view: ReplyView }
  | { outcome: 'not_sent'; reason: MailSendReason }
  | { outcome: 'unknown'; reason: UnknownReason; threadId: string; messageId: string; attemptedAt: number }

export interface ReadOptions {
  /** The Gmail sign-in's access token, from the control plane's own token store. */
  token: string
  /** A key for the account, under which its addresses and signature are cached briefly. */
  account: string
  /** Whether the sign-in's scopes cover the send-as settings, as the readiness check found. */
  canReadSettings: boolean
  timeZone: string
  fetcher?: Fetch
}

export type Prepared = { ok: true; plan: ReplyPlan } | { ok: false; reason: MailSendReason }

/**
 * Reads what a reply needs and plans it, sending nothing: the answered message (the one the call
 * names, or for a thread alone its newest message, resolved here once and kept in the plan) and
 * the user's addresses and signature. Control plane only.
 */
export async function prepareReply(args: ReplyArgs, options: ReadOptions): Promise<Prepared> {
  const { token } = options
  const fetcher = options.fetcher ?? fetch
  try {
    const id = args.messageId ?? (args.threadId === null ? null : await newestInThread(token, args.threadId, fetcher))
    if (id === null) {
      return { ok: false, reason: 'not_found' }
    }
    const answered = await readAnswered(token, id, fetcher)
    if (args.threadId !== null && answered.threadId !== args.threadId) {
      return { ok: false, reason: 'not_found' }
    }
    await verifySentChain(answered, token, fetcher)
    const identity = await identityOf(options.account, token, options.canReadSettings, fetcher)
    return { ok: true, plan: await planReply(args, answered, { identity, timeZone: options.timeZone }) }
  } catch (e) {
    if (e instanceof MailFailure) {
      return { ok: false, reason: e.reason }
    }
    throw new Error(`Seti could not plan the Gmail reply; nothing was sent (${e instanceof Error ? e.name : typeof e})`)
  }
}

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
function uploadBody(message: PlannedMessage): { body: Buffer; boundary: string } {
  let boundary = `seti-${randomUUID()}`
  while (message.raw.includes(boundary)) {
    boundary = `seti-${randomUUID()}`
  }
  const head =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify({ threadId: message.threadId })}\r\n` +
    `--${boundary}\r\nContent-Type: message/rfc822\r\n\r\n`
  const body = Buffer.concat([Buffer.from(head), message.raw, Buffer.from(`\r\n--${boundary}--\r\n`)])
  return { body, boundary }
}

/**
 * Sends a plan's message with one `users.messages.send` through the multipart upload, with its
 * thread id, exactly as the plan built it. The request is made once and never repeated, so a
 * reply goes out at most once.
 */
export async function sendReply(plan: ReplyPlan, options: { token: string; fetcher?: Fetch }): Promise<Delivery> {
  const { message } = plan
  const { body, boundary } = uploadBody(message)
  const attemptedAt = Date.now()
  const unknown = (reason: UnknownReason): Delivery => ({
    outcome: 'unknown',
    reason,
    threadId: message.threadId,
    messageId: message.messageId,
    attemptedAt,
  })
  let res: Response
  try {
    const headers = { ...bearer(options.token), 'content-type': `multipart/related; boundary=${boundary}` }
    res = await ask(options.fetcher ?? fetch, SEND_URL, { method: 'POST', headers, body }, SEND_MS)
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
  return { outcome: 'sent', id, threadId, view: plan.view }
}

/** The MCP tool result the connector gives for a sent message, so thread following reads it. */
export function connectorAnswer(sent: { id: string; threadId: string }) {
  const message = { id: sent.id, threadId: sent.threadId }
  return { content: [{ type: 'text' as const, text: JSON.stringify(message) }], structuredContent: message }
}

/** What Gmail shows after an unknown outcome. */
export type UnknownCheck =
  { state: 'sent'; id: string; threadId: string } | { state: 'not_seen' } | { state: 'unreachable' }

/**
 * Looks the reply of an unknown outcome up once, across the whole mailbox, by the Message-ID Seti
 * gave it (`rfc822msgid:`). `sent` names where it is. `not_seen` is not proof that it failed:
 * Gmail's search can lag behind a send, and Gmail may replace the Message-ID. The caller must
 * never send again on its own; only the user decides, after looking in Sent. Reads only.
 */
export async function checkUnknownSend(
  token: string,
  unknown: { messageId: string },
  fetcher: Fetch = fetch,
): Promise<UnknownCheck> {
  if (!MESSAGE_ID.test(unknown.messageId)) {
    return { state: 'not_seen' }
  }
  const query = new URLSearchParams({ q: `rfc822msgid:${unknown.messageId.slice(1, -1)}`, maxResults: '5' })
  let answer: Record<string, unknown>
  try {
    const res = await ask(fetcher, `${API}/messages?${query.toString()}`, { headers: bearer(token) })
    if (!res.ok) {
      await res.body?.cancel()
      return { state: 'unreachable' }
    }
    answer = await jsonOf(res, MAX_ANSWER)
  } catch {
    return { state: 'unreachable' }
  }
  const found = (Array.isArray(answer.messages) ? (answer.messages as unknown[]) : [])
    .filter(isRecord)
    .find((one) => GMAIL_ID.test(String(one.id)) && GMAIL_ID.test(String(one.threadId)))
  return found === undefined
    ? { state: 'not_seen' }
    : { state: 'sent', id: String(found.id), threadId: String(found.threadId) }
}
