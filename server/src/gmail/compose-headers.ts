import addressparser from 'nodemailer/lib/addressparser'
import { headerSafe } from './mime-text.js'

/** References keeps the first id and the latest ones, as RFC 5322 section 3.6.4 suggests. */
const MAX_REFERENCES = 21
const MSG_ID = /<[^<>\s\p{Cc}]{1,995}>/gu
/** Reply prefixes a subject may already carry, in English and the common localised forms. */
const REPLY_PREFIX = /^\s*(?:re|aw|sv|antw|ynt|odp|rif|vs)(?:\[\d{1,4}\])?\s*:/i

/** One recipient: an address and the display name to show it with. */
export interface Mailbox {
  name: string
  address: string
}

/** The thread's subject with one "Re: " in front, unless it already starts with a reply prefix. */
export function replySubject(answered: string): string {
  const subject = headerSafe(answered)
  if (REPLY_PREFIX.test(subject)) {
    return subject
  }
  return subject === '' ? 'Re:' : `Re: ${subject}`
}

/** The message ids a header names, in order, each with its angle brackets. */
const messageIds = (value: string | null): string[] => [...(value?.match(MSG_ID) ?? [])]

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

const PLAIN_ADDRESS = /^[^\s@<>()[\]\\,;:"]{1,64}@[^\s@<>()[\]\\,;:"]{1,255}$/

/** The mailboxes a header names, groups flattened; entries that are not addresses are skipped. */
function mailboxes(value: string): Mailbox[] {
  return addressparser(headerSafe(value), { flatten: true })
    .map((one) => ({ name: headerSafe(one.name), address: headerSafe(one.address) }))
    .filter((one) => PLAIN_ADDRESS.test(one.address))
}

/** Whether any entry of the call's lists is not exactly one address, which Seti refuses. */
export const badAddress = (list: readonly string[]) => list.some((one) => mailboxes(one).length !== 1)

/** The mailboxes given as plain addresses in the call's arguments. */
const given = (list: readonly string[]) => list.flatMap((one) => mailboxes(one))

const key = (box: Mailbox) => box.address.toLowerCase()

function fresh(list: readonly Mailbox[], taken: Set<string>): Mailbox[] {
  return list.filter((box) => {
    const id = key(box)
    if (taken.has(id)) {
      return false
    }
    taken.add(id)
    return true
  })
}

/** What the recipients are computed from. */
export interface RecipientInput {
  answered: { from: string; replyTo: string; to: string; cc: string }
  /** Every address of the user, lower case. */
  own: readonly string[]
  replyAll: boolean
  /** Whether the call is a `send_message`, whose own recipients are the whole list. */
  explicitOnly: boolean
  to: readonly string[]
  cc: readonly string[]
  bcc: readonly string[]
}

export interface Recipients {
  to: Mailbox[]
  cc: Mailbox[]
  bcc: Mailbox[]
}

/** To and Cc as Gmail's reply and reply-all pick them from the answered message. */
function defaults(input: RecipientInput): { to: Mailbox[]; cc: Mailbox[] } {
  const own = new Set(input.own)
  const notOwn = (box: Mailbox) => !own.has(key(box))
  const from = mailboxes(input.answered.from)
  const ownMessage = from.length > 0 && from.every((box) => own.has(key(box)))
  if (ownMessage) {
    return { to: mailboxes(input.answered.to), cc: input.replyAll ? mailboxes(input.answered.cc) : [] }
  }
  const replyTo = mailboxes(input.answered.replyTo)
  const to = replyTo.length > 0 ? replyTo : from
  const cc = input.replyAll ? [...mailboxes(input.answered.to), ...mailboxes(input.answered.cc)].filter(notOwn) : []
  return { to, cc }
}

/**
 * The reply's recipients. A `reply` takes Gmail's defaults (Reply-To else From; reply-all adds
 * the answered To and Cc less the user's own addresses; a reply to the user's own message goes to
 * its To and Cc), and a non-empty `to` or `cc` in the call replaces that list, as the connector
 * documents; an empty list counts as not given, as the connector cannot tell the two apart. A
 * `send_message` sends to its own lists alone. Repeats go, compared without case, To first.
 */
export function recipients(input: RecipientInput): Recipients {
  const base = input.explicitOnly ? { to: [], cc: [] } : defaults(input)
  const to = input.to.length > 0 ? given(input.to) : base.to
  const cc = input.cc.length > 0 ? given(input.cc) : base.cc
  const taken = new Set<string>()
  return { to: fresh(to, taken), cc: fresh(cc, taken), bcc: fresh(given(input.bcc), taken) }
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
