import addressparser from 'nodemailer/lib/addressparser'
import { decodeWords, headerSafe } from './mime-text.js'

/** One recipient: an address and the display name to show it with. */
export interface Mailbox {
  name: string
  address: string
}

/** A plain `local@domain` as the connector requires each of its addresses to be: ASCII, no name. */
const PLAIN =
  /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/
/** An address in a header of the answered message, which another client wrote. */
const HEADER_ADDRESS = /^[^\s@<>()[\]\\,;:"]{1,64}@[^\s@<>()[\]\\,;:"]{1,255}$/

/** Whether an entry of the call's lists is exactly one plain address; checked before any change. */
const isPlain = (entry: string) => !/\p{Cc}/u.test(entry) && PLAIN.test(entry.trim())

/** Whether any entry of the call's lists is not exactly one plain address, which Seti refuses. */
export const badAddress = (list: readonly string[]) => list.some((one) => !isPlain(one))

/** The call's plain addresses as mailboxes; only for lists `badAddress` passed. */
const given = (list: readonly string[]) => list.map((one) => ({ name: '', address: one.trim() }))

/**
 * The mailboxes an address header of the answered message names, groups flattened: the raw
 * value is parsed first and encoded words are decoded in display names only.
 */
export function mailboxes(value: string): Mailbox[] {
  return addressparser(value.replace(/\r?\n[ \t]/g, ' '), { flatten: true })
    .map((one) => ({ name: headerSafe(decodeWords(one.name)), address: headerSafe(one.address) }))
    .filter((one) => HEADER_ADDRESS.test(one.address))
}

export const addressKey = (box: Mailbox) => box.address.toLowerCase()

function fresh(list: readonly Mailbox[], taken: Set<string>): Mailbox[] {
  return list.filter((box) => {
    const id = addressKey(box)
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
  /** Whether the answered message is one the user sent, by its SENT label. */
  ownMessage: boolean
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
  const { answered, replyAll } = input
  if (input.ownMessage) {
    return { to: mailboxes(answered.to), cc: replyAll ? mailboxes(answered.cc) : [] }
  }
  const own = new Set(input.own)
  const replyTo = mailboxes(answered.replyTo)
  const to = replyTo.length > 0 ? replyTo : mailboxes(answered.from)
  const others = replyAll ? [...mailboxes(answered.to), ...mailboxes(answered.cc)] : []
  return { to, cc: others.filter((box) => !own.has(addressKey(box))) }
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
