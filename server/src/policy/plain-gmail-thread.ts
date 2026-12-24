import { inQuotes, plainLine, withoutHidden } from '@seti/shared'
import type { SeenText } from '../gmail/excerpt.js'

/** What an earlier read in the agent's turn said of a message; Seti never fetches mail for it. */
export interface SeenMessage {
  subject: string | null
  from: string | null
  date: string | null
  /** The id of the thread the read placed the message in; null when it named none. */
  thread: string | null
  /** The start of the message's plain text as the read showed it; null when it showed none. */
  excerpt: SeenText | null
}

/** The messages the agent's reads of this turn named, through the server the call goes to. */
export interface GmailLookup {
  message: (id: string) => SeenMessage | null
  /** The newest message of a thread the reads placed in it; absent where Seti cannot say. */
  newest?: (threadId: string) => SeenMessage | null
}

const textOf = (input: Record<string, unknown>, key: string) => {
  const value = input[key]
  return typeof value === 'string' ? value : null
}

/** The "Re:" marks a subject may start with, which a reply's subject carries once. */
const RE = /^(?:re\s*:\s*)+/i
const ANGLED = /<([^<>\s@]+@[^<>\s]+)>/
const BARE = /^\s*([^<>\s@"]+@[^<>\s"]+)\s*$/

/** A read's sender as Seti shows it: the address first, then any display name quoted and cut. */
export function senderOf(from: string): { address: string | null; name: string; shown: string } {
  const angled = ANGLED.exec(from)
  const found = angled?.[1] ?? BARE.exec(from)?.[1]
  const address = found === undefined ? null : plainLine(found, 120)
  const named =
    angled === null
      ? ''
      : from
          .replace(angled[0], '')
          .trim()
          .replace(/^"(.*)"$/, '$1')
  const name = plainLine(named, 40)
  if (address === null) {
    return { address, name, shown: `a sender shown as ${inQuotes(plainLine(from, 40))}` }
  }
  return { address, name, shown: name === '' || name === address ? address : `${address} (${inQuotes(name)})` }
}

/**
 * The sender as the block on what a reply answers names them: in full, or where the headline
 * already names their address, by name alone with the address in a tooltip, else not at all.
 */
export function blockSender(from: string, shown: (address: string) => boolean) {
  const { address, name } = senderOf(from)
  if (address === null || !shown(address)) {
    return { from: senderOf(from).shown, fromHint: null }
  }
  return name === '' || name === address ? { from: null, fromHint: null } : { from: name, fromHint: address }
}

/**
 * The message a send or draft answers: the one it names, else the newest of its thread the reads
 * placed there, since a thread is answered at its latest message.
 */
function answeredMessage(replyTo: string | null, thread: string | null, look: GmailLookup): SeenMessage | null {
  if (replyTo !== null) {
    return look.message(replyTo)
  }
  return thread === null ? null : (look.newest?.(thread) ?? look.message(thread))
}

/**
 * The message the email answers or forwards, as a read of the same server named it, and whether
 * the email answers a thread. A send or draft naming a message and a thread the read does not
 * place it in counts as unseen.
 */
export function answeredOf(verb: string, input: Record<string, unknown>, look: GmailLookup) {
  const messageId = textOf(input, 'messageId')
  if (verb === 'reply' || verb === 'forward') {
    return { seen: messageId === null ? null : look.message(messageId), answers: verb === 'reply' }
  }
  const replyTo = textOf(input, 'replyToMessageId')
  const thread = textOf(input, 'replyThreadId')
  const answers = (verb === 'send' || verb === 'draft') && (replyTo ?? thread) !== null
  const seen = answeredMessage(replyTo, thread, look)
  const placed = replyTo === null || thread === null || seen?.thread === thread
  return { seen: answers && placed ? seen : null, answers }
}

/**
 * The subject of the thread a read named, on one clean line with any "Re:" taken off, and whether
 * its subject, sender or date held hidden characters; null when Seti saw none.
 */
export function threadOf(answers: boolean, seen: SeenMessage | null): { thread: string | null; hid: boolean } {
  if (!answers || seen === null) {
    return { thread: null, hid: false }
  }
  const hid = [seen.subject, seen.from, seen.date].some((one) => withoutHidden(one ?? '').hid)
  const thread = plainLine(seen.subject ?? '', 120)
    .replace(RE, '')
    .trim()
  return { thread: thread === '' ? null : thread, hid }
}

const dated = (seen: SeenMessage) => (seen.date === null ? '' : `, dated ${inQuotes(plainLine(seen.date, 40))}`)

/** What a forward carries as an earlier read in the turn named it, else that it is not shown. */
export function forwardFact(seen: SeenMessage | null): string {
  if (seen === null || (seen.subject === null && seen.from === null)) {
    return 'Forwards a message Seti has not seen; its content is not shown here'
  }
  const subject = seen.subject === null ? 'a message' : inQuotes(plainLine(seen.subject, 120))
  const from = seen.from === null ? '' : ` from ${senderOf(seen.from).shown}`
  return `Forwards ${subject}${from}${dated(seen)}`
}

/**
 * Whom and when a reply answers, as an earlier read named the message; a send or draft into a
 * thread names its subject too, since its own subject line is the agent's. Else it says so.
 */
export function threadFact(verb: string, seen: SeenMessage | null, thread: string | null): string {
  if (seen === null || (seen.subject === null && seen.from === null)) {
    const where = verb === 'reply' ? 'Replies in a thread' : 'In a thread'
    return `${where} Seti has not seen; its subject is not shown here`
  }
  const named = verb === 'reply' || thread === null ? null : inQuotes(thread)
  const from = seen.from === null ? null : senderOf(seen.from).shown
  const whom = [named, from].filter((one) => one !== null).join(' from ')
  return `In reply to ${whom === '' ? 'a message' : whom}${dated(seen)}`
}

/** The fact a reply gets when the person it answers is left out of the recipients it names. */
export const LEFT_OUT = 'The person being answered is not among the recipients'

/**
 * Whether the call names its recipients and the sender of the message it answers is not one of
 * them; a reply to everyone, or one that names none, goes to the sender anyway.
 */
export function leavesOutSender(seen: SeenMessage | null, all: readonly string[], replyAll: boolean): boolean {
  const from = seen?.from ?? null
  const address = from === null ? null : senderOf(from).address
  if (address === null || all.length === 0 || replyAll) {
    return false
  }
  return !all.some((one) => one.toLowerCase() === address.toLowerCase())
}
