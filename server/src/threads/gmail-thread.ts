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
  /** A bounce or other mail from an address no person reads. */
  auto: boolean
  text: string
  /** The subject line as the answer gives it; null when it gives none. */
  subject: string | null
}

type Fields = Record<string, unknown>

const GMAIL_ID = /^[0-9a-f]{8,32}$/i
const MACHINE = /^(?:mailer-daemon|postmaster|no-?reply|do-?not-?reply)@/i
const QUOTE_START = [/^-{2,}\s*Original Message\s*-{2,}/i, /^From: .+$/]
const ATTRIBUTION = /^On\s/
const WROTE = /wrote:\s*$/

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value : null)

/** Whether a line starts the quoted mail: `On <date>, <name> wrote:`, which Gmail may wrap. */
function quoteStarts(lines: readonly string[], index: number): boolean {
  const line = lines[index]?.trim() ?? ''
  if (QUOTE_START.some((pattern) => pattern.test(line))) {
    return true
  }
  return ATTRIBUTION.test(line) && [line, lines[index + 1]?.trim() ?? ''].some((each) => WROTE.test(each))
}

/** A reply's own words: the lines before the quoted mail it answers, without quoted lines. */
export function newWords(body: string): string {
  const lines = body.replaceAll('\r\n', '\n').split('\n')
  const end = lines.findIndex((_, index) => quoteStarts(lines, index))
  return (end === -1 ? lines : lines.slice(0, end))
    .filter((line) => !line.trimStart().startsWith('>'))
    .join('\n')
    .trim()
}

/** One address: a local part and a domain, with no spaces or angle brackets. */
function isAddress(value: string): boolean {
  const at = value.indexOf('@')
  return at > 0 && at < value.length - 1 && !/[\s<>]/.test(value) && !value.includes('@', at + 1)
}

/** The name the sender's own header gave, from the answer's `addressDisplayNames`. */
function nameOf(names: unknown, address: string): string | null {
  const list: unknown[] = Array.isArray(names) ? names : []
  const entry = list.find(
    (each) => isRecord(each) && typeof each.emailAddress === 'string' && each.emailAddress.toLowerCase() === address,
  )
  return isRecord(entry) ? text(entry.displayName) : null
}

function senderOf(message: Fields): { from: string | null; from_name: string | null } {
  const address = text(message.sender)?.trim().toLowerCase() ?? ''
  if (!isAddress(address)) {
    return { from: null, from_name: null }
  }
  return { from: address, from_name: nameOf(message.addressDisplayNames, address) }
}

function timeOf(message: Fields): number | null {
  const internal = Number(message.internalDate)
  if (Number.isFinite(internal) && internal > 0) {
    return internal
  }
  const date = Date.parse(text(message.date) ?? '')
  return Number.isNaN(date) ? null : date
}

function messageOf(value: Fields): GmailMessage | null {
  const id = typeof value.id === 'string' && GMAIL_ID.test(value.id) ? value.id : null
  if (id === null) {
    return null
  }
  const sender = senderOf(value)
  const labels = Array.isArray(value.labelIds) ? value.labelIds.filter((l): l is string => typeof l === 'string') : []
  return {
    id,
    ...sender,
    labels,
    at: timeOf(value),
    auto: sender.from !== null && MACHINE.test(sender.from),
    text: newWords(text(value.plaintextBody) ?? ''),
    subject: text(value.subject),
  }
}

/** The messages of a get_thread answer in its plain-text format, as Google's server lists them. */
export function threadMessages(answer: unknown): GmailMessage[] {
  const list: unknown[] = isRecord(answer) && Array.isArray(answer.messages) ? answer.messages : []
  return list.flatMap((value) => {
    const message = isRecord(value) ? messageOf(value) : null
    return message === null ? [] : [message]
  })
}
