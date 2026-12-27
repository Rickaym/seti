import { isRecord } from '@seti/shared'
import type { Fetch } from '../mcp-oauth.js'
import { readHtml } from '../policy/email-html.js'
import { mailboxes } from './addresses.js'
import type { Json } from './http.js'
import { MailFailure, readGmailPath, readPayload, textOf } from './message.js'
import { decodeWords } from './mime-text.js'
import { bodyParts, isAttachment, partsOf, type GmailPart } from './parts.js'

const MAX_THREAD = 16 * 1024 * 1024
const MAX_TEXT = 1024 * 1024
const MAX_LIST = 2 * 1024 * 1024
const idPattern = /^[a-f0-9]{8,32}$/i
const str = (value: unknown) => (typeof value === 'string' ? value : '')

function idOf(value: unknown) {
  if (typeof value !== 'string' || !idPattern.test(value)) {
    throw new MailFailure('unreadable_answer')
  }
  return value
}

function records(value: unknown): Json[] {
  if (!Array.isArray(value) || !value.every(isRecord)) {
    throw new MailFailure('unreadable_answer')
  }
  return value
}

/** Attachment details only. Opening a file still goes through the guarded attachments mod. */
function attachments(part: GmailPart): Json[] {
  if (part.mimeType.startsWith('multipart/')) {
    return part.parts.flatMap(attachments)
  }
  return isAttachment(part) ? [{ filename: part.filename, mimeType: part.mimeType, size: part.size }] : []
}

function fields(message: Json, root: GmailPart) {
  const header = (name: string) => root.headers.get(name) ?? ''
  const from = header('from')
  const senders = mailboxes(from)
  return {
    id: idOf(message.id),
    threadId: idOf(message.threadId),
    labelIds: Array.isArray(message.labelIds)
      ? message.labelIds.filter((one): one is string => typeof one === 'string')
      : [],
    internalDate: str(message.internalDate),
    date: header('date'),
    subject: decodeWords(header('subject')),
    from,
    sender: senders[0]?.address ?? '',
    addressDisplayNames: senders.map(({ name, address }) => ({ emailAddress: address, displayName: name })),
    to: header('to'),
    cc: header('cc'),
    replyTo: header('reply-to'),
    rfcMessageId: header('message-id'),
    inReplyTo: header('in-reply-to'),
    references: header('references'),
    attachments: attachments(root),
  }
}

async function opened(token: string, message: Json, root: GmailPart, fetcher: Fetch) {
  const info = fields(message, root)
  const { text, html } = bodyParts(root)
  const part = text ?? html
  const body = await textOf({ token, message: info.id, fetcher }, part, MAX_TEXT)
  if (part !== null && body === null && part.size !== 0) {
    throw new MailFailure('unreadable_answer')
  }
  const plaintextBody = text === null && body !== null ? readHtml(body).text : (body ?? '')
  return { ...info, plaintextBody }
}

export async function nativeMessage(token: string, id: string, fetcher: Fetch) {
  const { message, root } = await readPayload(token, id, fetcher)
  if (message.id !== id) {
    throw new MailFailure('unreadable_answer')
  }
  return opened(token, message, root, fetcher)
}

/** The same plain-text message shape is consumed by follows and the runtime read tracker. */
export async function nativeThread(token: string, id: string, fetcher: Fetch) {
  const thread = await readGmailPath(token, `threads/${idOf(id)}?format=full`, MAX_THREAD, fetcher)
  if (thread.id !== id) {
    throw new MailFailure('unreadable_answer')
  }
  const messages = []
  let remaining = MAX_THREAD
  let external = 0
  for (const message of records(thread.messages)) {
    const root = partsOf(message.payload)
    if (root === null || message.threadId !== id) {
      throw new MailFailure('unreadable_answer')
    }
    const { text, html } = bodyParts(root)
    if (typeof (text ?? html)?.attachmentId === 'string' && ++external > 10) {
      throw new MailFailure('too_large')
    }
    const item = await opened(token, message, root, fetcher)
    remaining -= Buffer.byteLength(item.plaintextBody)
    if (remaining < 0) {
      throw new MailFailure('too_large')
    }
    messages.push(item)
  }
  return { id, messages }
}

interface Search {
  query?: string | undefined
  q?: string | undefined
  pageToken?: string | undefined
  maxResults?: number | undefined
  labelIds?: string[] | undefined
  includeSpamTrash?: boolean | undefined
}

/** Thread search returns snippets and IDs only. It never counts as opening a message. */
export async function nativeSearch(token: string, input: Search, fetcher: Fetch) {
  const params = new URLSearchParams({ maxResults: String(input.maxResults ?? 20) })
  const query = input.query ?? input.q
  if (query !== undefined) {
    params.set('q', query)
  }
  if (input.pageToken !== undefined) {
    params.set('pageToken', input.pageToken)
  }
  if (input.includeSpamTrash === true) {
    params.set('includeSpamTrash', 'true')
  }
  for (const label of input.labelIds ?? []) {
    params.append('labelIds', label)
  }
  const result = await readGmailPath(token, `threads?${params.toString()}`, MAX_LIST, fetcher)
  const threads = records(result.threads ?? []).map((thread) => ({ id: idOf(thread.id), snippet: str(thread.snippet) }))
  return {
    threads,
    nextPageToken: typeof result.nextPageToken === 'string' ? result.nextPageToken : null,
    resultSizeEstimate: typeof result.resultSizeEstimate === 'number' ? result.resultSizeEstimate : null,
  }
}

export async function nativeLabels(token: string, fetcher: Fetch) {
  const result = await readGmailPath(token, 'labels', MAX_LIST, fetcher)
  return {
    labels: records(result.labels).map((label) => ({
      id: str(label.id),
      name: str(label.name),
      type: str(label.type),
    })),
  }
}
