import { mailboxes, type Mailbox } from './addresses.js'
import { headerSafe } from './mime-text.js'

/** References keeps the first id and the latest ones, as RFC 5322 section 3.6.4 suggests. */
const MAX_REFERENCES = 21
/** A message id of printable ASCII without quotes or brackets inside its own angle brackets. */
const MSG_ID = /<[!#-;=?-~]{1,995}>/g
/** Reply prefixes a subject may already carry, in English and the common localised forms. */
const REPLY_PREFIX = /^\s*(?:re|aw|sv|antw|ynt|odp|rif|vs)(?:\[\d{1,4}\])?\s*:/i

/** The thread's subject with one "Re: " in front, unless it already starts with a reply prefix. */
export function replySubject(answered: string): string {
  const subject = headerSafe(answered)
  if (REPLY_PREFIX.test(subject)) {
    return subject
  }
  return subject === '' ? 'Re:' : `Re: ${subject}`
}

/** The message ids a header names, in order, each with its angle brackets. */
export const messageIds = (value: string | null): string[] => [...(value?.match(MSG_ID) ?? [])]

/** The answered message's Message-ID as one bracketed id; null when it has none Seti can use. */
export function inReplyTo(messageId: string | null): string | null {
  const [first] = messageIds(messageId)
  return first ?? null
}

/**
 * The reply's References: the answered message's References (else its In-Reply-To) plus its
 * Message-ID, without repeats, cut to the first id and the latest MAX_REFERENCES - 1.
 */
export function references(answered: {
  references: string | null
  inReplyTo: string | null
  messageId: string | null
}) {
  const earlier = messageIds(answered.references)
  const chain = [...(earlier.length > 0 ? earlier : messageIds(answered.inReplyTo).slice(0, 1))]
  const own = inReplyTo(answered.messageId)
  if (own !== null) {
    chain.push(own)
  }
  const unique = chain.filter((id, at) => chain.indexOf(id) === at)
  if (unique.length <= MAX_REFERENCES) {
    return unique
  }
  return [unique[0] ?? '', ...unique.slice(unique.length - (MAX_REFERENCES - 1))]
}

const ATTRIBUTION: Intl.DateTimeFormatOptions = {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
}

function formatter(timeZone: string): Intl.DateTimeFormat {
  try {
    return new Intl.DateTimeFormat('en-GB', { ...ATTRIBUTION, timeZone })
  } catch {
    return new Intl.DateTimeFormat('en-GB', { ...ATTRIBUTION, timeZone: 'UTC' })
  }
}

/** When the answered message was sent, in milliseconds: its Date header, else Gmail's own time. */
export function sentAt(date: string | null, internalDate: number | null): number | null {
  const parsed = date === null ? Number.NaN : Date.parse(date)
  return Number.isNaN(parsed) ? internalDate : parsed
}

const display = (box: Mailbox) => (box.name === '' ? box.address : box.name)

/** Gmail's quote line, "On Thu, 24 Dec 2026 at 16:14, Name <address> wrote:", in the zone given. */
export function attribution(from: string, at: number | null, timeZone: string): string {
  const [sender] = mailboxes(from)
  const who = sender === undefined ? headerSafe(from) : `${display(sender)} <${sender.address}>`
  if (at === null) {
    return `${who} wrote:`
  }
  const parts = Object.fromEntries(
    formatter(timeZone)
      .formatToParts(new Date(at))
      .map((part) => [part.type, part.value]),
  )
  const when = `${parts.weekday ?? ''}, ${parts.day ?? ''} ${parts.month ?? ''} ${parts.year ?? ''} at ${parts.hour ?? ''}:${parts.minute ?? ''}`
  return `On ${when}, ${who} wrote:`
}
