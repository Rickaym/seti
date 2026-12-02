import { isRecord } from '@seti/shared'

/** One message of a Gmail thread as Seti reads it: who wrote it, when, and its new words. */
export interface GmailMessage {
  id: string
  /** The sender's address; null when the answer gives none. */
  from: string | null
  from_name: string | null
  labels: string[]
  /** When it arrived, in ms; null when the answer gives no time. */
  at: number | null
  /** An out-of-office answer, a bounce or other mail no person wrote. */
  auto: boolean
  text: string
}

type Fields = Record<string, unknown>

const GMAIL_ID = /^[0-9a-f]{8,32}$/i
const MACHINE = /^(?:mailer-daemon|postmaster|no-?reply|do-?not-?reply)@/i
const QUOTE_START = [/^On .+wrote:\s*$/, /^-{2,}\s*Original Message\s*-{2,}/i, /^From: .+$/]
const DEPTH = 6

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value : null)

function headersOf(message: Fields): Map<string, string> {
  const lists = [message.headers, isRecord(message.payload) ? message.payload.headers : undefined]
  const found = new Map<string, string>()
  for (const header of lists.flatMap((list): unknown[] => (Array.isArray(list) ? list : []))) {
    if (isRecord(header) && typeof header.name === 'string' && typeof header.value === 'string') {
      found.set(header.name.toLowerCase(), header.value)
    }
  }
  for (const name of ['from', 'date', 'subject']) {
    const direct = text(message[name])
    if (direct !== null && !found.has(name)) {
      found.set(name, direct)
    }
  }
  return found
}

const decode = (data: string) => Buffer.from(data.replaceAll('-', '+').replaceAll('_', '/'), 'base64').toString('utf8')

/** The first text/plain body in a message's parts, decoded. */
function plainPart(part: unknown, depth = 0): string | null {
  if (!isRecord(part) || depth > DEPTH) {
    return null
  }
  const body = isRecord(part.body) ? text(part.body.data) : null
  if (part.mimeType === 'text/plain' && body !== null) {
    return decode(body)
  }
  const parts = Array.isArray(part.parts) ? part.parts : []
  for (const inner of parts) {
    const found = plainPart(inner, depth + 1)
    if (found !== null) {
      return found
    }
  }
  return null
}

/** A reply's own words: the lines before the quoted mail it answers, without quoted lines. */
export function newWords(body: string): string {
  const lines = body.replaceAll('\r\n', '\n').split('\n')
  const end = lines.findIndex((line) => QUOTE_START.some((pattern) => pattern.test(line.trim())))
  return (end === -1 ? lines : lines.slice(0, end))
    .filter((line) => !line.trimStart().startsWith('>'))
    .join('\n')
    .trim()
}

function bodyOf(message: Fields): string {
  const direct = text(message.body) ?? text(message.text) ?? text(message.plainText)
  return newWords(plainPart(message.payload) ?? direct ?? text(message.snippet) ?? '')
}

/** One address: a local part and a domain, with no spaces or angle brackets. */
function isAddress(value: string): boolean {
  const at = value.indexOf('@')
  return at > 0 && at < value.length - 1 && !/[\s<>]/.test(value) && !value.includes('@', at + 1)
}

function senderOf(from: string | undefined): { from: string | null; from_name: string | null } {
  const value = from?.trim() ?? ''
  const open = value.lastIndexOf('<')
  const close = value.endsWith('>') ? value.length - 1 : value.length
  const address = open === -1 ? value : value.slice(open + 1, close)
  if (!isAddress(address)) {
    return { from: null, from_name: null }
  }
  const name = open === -1 ? '' : value.slice(0, open).trim().replaceAll('"', '')
  return { from: address, from_name: name === '' ? null : name }
}

function automatic(headers: Map<string, string>, from: string | null): boolean {
  const submitted = headers.get('auto-submitted')
  const precedence = headers.get('precedence')?.toLowerCase()
  return (
    (submitted !== undefined && submitted.toLowerCase() !== 'no') ||
    headers.has('x-autoreply') ||
    headers.has('x-autorespond') ||
    precedence === 'auto_reply' ||
    precedence === 'bulk' ||
    (from !== null && MACHINE.test(from))
  )
}

function timeOf(message: Fields, headers: Map<string, string>): number | null {
  const internal = Number(message.internalDate)
  if (Number.isFinite(internal) && internal > 0) {
    return internal
  }
  const date = Date.parse(headers.get('date') ?? '')
  return Number.isNaN(date) ? null : date
}

function messageOf(value: Fields): GmailMessage | null {
  const id = typeof value.id === 'string' && GMAIL_ID.test(value.id) ? value.id : null
  if (id === null) {
    return null
  }
  const headers = headersOf(value)
  const sender = senderOf(headers.get('from'))
  const labels = Array.isArray(value.labelIds) ? value.labelIds.filter((l): l is string => typeof l === 'string') : []
  return {
    id,
    ...sender,
    labels,
    at: timeOf(value, headers),
    auto: automatic(headers, sender.from),
    text: bodyOf(value),
  }
}

/** The messages a get_thread answer lists: its `messages`, at the top or inside a `thread`. */
export function threadMessages(answer: unknown): GmailMessage[] {
  const root = isRecord(answer) && isRecord(answer.thread) ? answer.thread : answer
  const nested = isRecord(root) && Array.isArray(root.messages) ? root.messages : []
  const list: unknown[] = Array.isArray(root) ? root : nested
  return list.flatMap((value) => {
    const message = isRecord(value) ? messageOf(value) : null
    return message === null ? [] : [message]
  })
}
