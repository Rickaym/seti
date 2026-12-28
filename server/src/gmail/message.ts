import { isRecord, type MailSendReason } from '@seti/shared'
import type { Fetch } from '../mcp-oauth.js'
import { inReplyTo, messageIds } from './compose-headers.js'
import { ask, bearer, cappedBytes, errorReasons, jsonOf, Unreachable, type Json } from './http.js'
import { decodeText, decodeWords } from './mime-text.js'
import { bodyParts, contentId, param, partsOf, type GmailPart } from './parts.js'

const API = 'https://gmail.googleapis.com/gmail/v1/users/me'
/** A full message read with its inline text, and a thread's message list. */
const MAX_MESSAGE = 16 * 1024 * 1024
const MAX_THREAD = 2 * 1024 * 1024
/** The original's inline images the quote shows again: count, each and all together. */
const MAX_IMAGES = 20
const MAX_IMAGE = 5 * 1024 * 1024
const MAX_IMAGES_TOTAL = 10 * 1024 * 1024
const GMAIL_ID = /^[0-9a-f]{8,32}$/i
const ATTACHMENT_ID = /^[\w-]{1,1024}$/

/** A failure Seti names in plain words; nothing was sent when a read throws it. */
export class MailFailure extends Error {
  readonly reason: MailSendReason

  constructor(reason: MailSendReason) {
    super(`Gmail reply failed: ${reason}`)
    this.reason = reason
  }
}

/** An inline image of the answered message, shown again in the quote. */
export interface QuotedImage {
  cid: string
  /** The raster type its bytes show, never the type the sender declared. */
  type: RasterType
  content: Buffer
}

/** The image types a quote shows again, by their file extension. */
export type RasterType = 'png' | 'jpeg' | 'gif' | 'webp'

/** The raster type an image's first bytes show; null for anything else, SVG included. */
export function rasterType(bytes: Buffer): RasterType | null {
  if (bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) {
    return 'png'
  }
  if (bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) {
    return 'jpeg'
  }
  if (/^GIF8[79]a$/.test(bytes.subarray(0, 6).toString('latin1'))) {
    return 'gif'
  }
  const webp = bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP'
  return webp ? 'webp' : null
}

/** What a reply needs of the message it answers. */
export interface AnsweredMessage {
  id: string
  threadId: string
  /** The RFC 5322 Message-ID with its angle brackets; null when the message has none. */
  messageId: string | null
  references: string | null
  inReplyTo: string | null
  subject: string
  /** Whether the user sent it, by Gmail's SENT label. */
  sentByUser: boolean
  from: string
  replyTo: string
  to: string
  cc: string
  date: string | null
  /** When Gmail received it, in milliseconds; used when the Date header does not parse. */
  internalDate: number | null
  text: string | null
  html: string | null
  images: QuotedImage[]
}

/** The reason a Gmail API refusal names, for reads and the send alike. */
export function refusalReason(status: number, body: Json): MailSendReason {
  const reasons = errorReasons(body)
  if (reasons.some((reason) => reason === 'SERVICE_DISABLED' || reason === 'accessNotConfigured')) {
    return 'api_disabled'
  }
  if (reasons.some((reason) => /SCOPE_INSUFFICIENT|insufficientPermissions/.test(reason))) {
    return 'scope_missing'
  }
  if (status === 429 || reasons.some((reason) => /rateLimit|RATE_LIMIT/i.test(reason))) {
    return 'rate_limited'
  }
  if (status === 401 || status === 403) {
    return 'token_refused'
  }
  if (status === 404) {
    return 'not_found'
  }
  if (status === 413) {
    return 'too_large'
  }
  return status >= 500 ? 'server_error' : 'rejected'
}

/** One read of the Gmail API as JSON; a refusal or an answer past `max` throws a MailFailure. */
async function readJson(token: string, url: string, max: number, fetcher: Fetch): Promise<Json> {
  let res: Response
  try {
    res = await ask(fetcher, url, { headers: bearer(token) })
  } catch (e) {
    throw e instanceof Unreachable ? new MailFailure('network') : e
  }
  if (!res.ok) {
    throw new MailFailure(refusalReason(res.status, await jsonOf(res, 64 * 1024)))
  }
  const bytes = await cappedBytes(res, max)
  if (bytes === null) {
    throw new MailFailure('too_large')
  }
  try {
    const parsed: unknown = JSON.parse(bytes.toString('utf8'))
    return isRecord(parsed) ? parsed : {}
  } catch {
    throw new MailFailure('unreadable_answer')
  }
}

/** A bounded, authenticated read under the current Gmail user's REST API. */
export async function readGmailPath(token: string, path: string, max: number, fetcher: Fetch) {
  return readJson(token, `${API}/${path}`, max, fetcher)
}

const str = (value: unknown) => (typeof value === 'string' ? value : '')

/** The newest message of a thread that is not a draft: the one a thread-naming send answers. */
export async function newestInThread(token: string, threadId: string, fetcher: Fetch): Promise<string> {
  if (!GMAIL_ID.test(threadId)) {
    throw new MailFailure('not_found')
  }
  const url = `${API}/threads/${threadId}?format=metadata&metadataHeaders=Message-ID`
  const thread = await readJson(token, url, MAX_THREAD, fetcher)
  const messages = (Array.isArray(thread.messages) ? (thread.messages as unknown[]) : []).filter(isRecord)
  const sent = messages.filter((one) => !(Array.isArray(one.labelIds) && one.labelIds.includes('DRAFT')))
  const newest = sent.toSorted((a, b) => Number(str(b.internalDate)) - Number(str(a.internalDate)))[0]
  const id = str(newest?.id)
  if (!GMAIL_ID.test(id)) {
    throw new MailFailure('not_found')
  }
  return id
}

/** The message being read, with what each further read of it needs. */
interface Reading {
  token: string
  message: string
  fetcher: Fetch
}

/** A part's content: inline data, else fetched by its attachment id within `max` bytes. */
export async function encodedPart({ token, message, fetcher }: Reading, part: GmailPart, max: number) {
  if (part.data !== null) {
    return part.data
  }
  if (part.attachmentId === null || !ATTACHMENT_ID.test(part.attachmentId)) {
    return null
  }
  const url = `${API}/messages/${message}/attachments/${part.attachmentId}`
  const answer = await readJson(token, url, Math.ceil((max * 4) / 3) + 1024, fetcher)
  return typeof answer.data === 'string' ? answer.data : null
}

async function contentOf(reading: Reading, part: GmailPart, max: number) {
  const data = await encodedPart(reading, part, max)
  return data === null ? null : Buffer.from(data, 'base64url')
}

export async function textOf(reading: Reading, part: GmailPart | null, max = MAX_MESSAGE) {
  if (part === null) {
    return null
  }
  if (part.size !== null && part.size > max) {
    throw new MailFailure('too_large')
  }
  const bytes = await contentOf(reading, part, max)
  if (bytes !== null && bytes.byteLength > max) {
    throw new MailFailure('too_large')
  }
  return bytes === null ? null : decodeText(bytes, param(part, 'charset'))
}

/** The inline images the HTML refers to by `cid:`, within the count and size caps. */
async function imagesOf(reading: Reading, html: string | null, parts: GmailPart[]) {
  const images: QuotedImage[] = []
  let total = 0
  for (const part of parts.slice(0, MAX_IMAGES)) {
    const cid = contentId(part)
    if (cid === null || html?.includes(`cid:${cid}`) !== true) {
      continue
    }
    const content = await contentOf(reading, part, MAX_IMAGE)
    const type = content === null ? null : rasterType(content)
    if (
      content !== null &&
      type !== null &&
      content.byteLength <= MAX_IMAGE &&
      total + content.byteLength <= MAX_IMAGES_TOTAL
    ) {
      total += content.byteLength
      images.push({ cid, type, content })
    }
  }
  return images
}

const labelsOf = (message: Json) =>
  Array.isArray(message.labelIds) ? (message.labelIds as unknown[]).filter((one) => typeof one === 'string') : []
const header = (root: GmailPart, name: string) => root.headers.get(name) ?? ''
const orNull = (value: string) => (value.trim() === '' ? null : value.trim())

function parentId(root: GmailPart) {
  return inReplyTo(header(root, 'in-reply-to')) ?? messageIds(header(root, 'references')).at(-1)
}

/** Trace our sent replies back to the original or an incoming message. */
export async function verifySentChain(answered: AnsweredMessage, token: string, fetcher: Fetch) {
  if (!answered.sentByUser || answered.id === answered.threadId) {
    return
  }
  let parent = inReplyTo(answered.inReplyTo) ?? messageIds(answered.references).at(-1)
  if (parent === undefined) {
    throw new MailFailure('detached_reply')
  }
  const fields = 'metadataHeaders=Message-ID&metadataHeaders=In-Reply-To&metadataHeaders=References'
  const thread = await readGmailPath(
    token,
    `threads/${answered.threadId}?format=metadata&${fields}`,
    MAX_THREAD,
    fetcher,
  )
  const messages = (Array.isArray(thread.messages) ? (thread.messages as unknown[]) : []).filter(isRecord)
  const earlier = messages.slice(
    0,
    Math.max(
      0,
      messages.findIndex((one) => one.id === answered.id),
    ),
  )
  for (const one of earlier.toReversed()) {
    const root = partsOf(one.payload)
    if (!root || labelsOf(one).includes('DRAFT') || inReplyTo(header(root, 'message-id')) !== parent) {
      continue
    }
    if (one.id === answered.threadId || !labelsOf(one).includes('SENT')) {
      return
    }
    parent = parentId(root)
    if (parent === undefined) {
      break
    }
  }
  throw new MailFailure('detached_reply')
}

/** Reads the tree without resolving remote attachments or decoding message text. */
export async function readPayload(token: string, id: string, fetcher: Fetch) {
  if (!GMAIL_ID.test(id)) {
    throw new MailFailure('not_found')
  }
  const message = await readJson(token, `${API}/messages/${id}?format=full`, MAX_MESSAGE, fetcher)
  const root = partsOf(message.payload)
  if (root === null) {
    throw new MailFailure('unreadable_answer')
  }
  return { message, root }
}

/** Reads the answered message with `format=full`: its RFC 5322 headers, bodies and images. */
export async function readAnswered(token: string, id: string, fetcher: Fetch): Promise<AnsweredMessage> {
  const { message, root } = await readPayload(token, id, fetcher)
  const threadId = str(message.threadId)
  if (!GMAIL_ID.test(threadId)) {
    throw new MailFailure('unreadable_answer')
  }
  const found = bodyParts(root)
  const reading = { token, message: id, fetcher }
  const html = await textOf(reading, found.html)
  const internal = Number(str(message.internalDate))
  return {
    id,
    threadId,
    messageId: orNull(header(root, 'message-id')),
    references: orNull(header(root, 'references')),
    inReplyTo: orNull(header(root, 'in-reply-to')),
    subject: decodeWords(header(root, 'subject')),
    sentByUser: labelsOf(message).includes('SENT'),
    from: header(root, 'from'),
    replyTo: header(root, 'reply-to'),
    to: header(root, 'to'),
    cc: header(root, 'cc'),
    date: orNull(header(root, 'date')),
    internalDate: Number.isFinite(internal) && internal > 0 ? internal : null,
    text: await textOf(reading, found.text),
    html,
    images: await imagesOf(reading, html, found.images),
  }
}
