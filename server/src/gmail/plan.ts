import { isRecord } from '@seti/shared'
import { addressKey, badAddress, mailboxes, recipients, type Mailbox } from './addresses.js'
import type { ReplyArgs } from './args.js'
import { ownAttachments, quotedAttachments, type PlannedAttachment, type PlannedPart } from './attachments.js'
import { attribution, inReplyTo, references, replySubject, sentAt } from './compose-headers.js'
import { buildMessage } from './compose.js'
import type { Identity, SignatureState } from './identity.js'
import { MailFailure, type AnsweredMessage } from './message.js'
import { headerSafe } from './mime-text.js'
import { ownText, signatureParts } from './own-text.js'
import { quoteOf, replyBodies } from './quote.js'

/** A recipient as the reply will address it, whether the answered message named it too, and
 * whether it is one of the user's own addresses. */
interface PlannedRecipient extends Mailbox {
  onAnswered: boolean
  own: boolean
}

/** Everything a person needs to see of a reply before it goes, computed by the composer. */
export interface ReplyView {
  answered: {
    id: string
    threadId: string
    from: Mailbox | null
    subject: string
    /** When it was sent, in milliseconds; null when neither its Date nor Gmail's time is known. */
    date: number | null
    /** Whether its Reply-To names other addresses than its From. */
    replyToDiffers: boolean
    /** Whether the user sent it, by Gmail's SENT label. */
    sentByUser: boolean
  }
  subject: string
  /** Whether the thread's subject replaced a different subject the call gave. */
  subjectReplaced: boolean
  to: PlannedRecipient[]
  cc: PlannedRecipient[]
  bcc: PlannedRecipient[]
  quote: { included: boolean; length: number; clipped: boolean }
  attachments: PlannedAttachment[]
  signature: SignatureState
  /** Whether the text part was taken from the HTML because the call's `body` did not match it. */
  textDerived: boolean
  /** The raw message's size in bytes. */
  size: number
}

/** The message a plan sends, byte for byte; nothing else is read when it goes. */
export interface PlannedMessage {
  raw: Buffer
  /** The Message-ID Seti gave the reply, which Gmail may keep or replace. */
  messageId: string
  threadId: string
}

/** A reply ready to send: what to show, and the exact message that goes after the user's Send. */
export interface ReplyPlan {
  view: ReplyView
  message: PlannedMessage
}

/** What a plan is made from besides the call: the zone its "On ... wrote:" line is written in. */
export interface PlanContext {
  identity: Identity
  timeZone: string
}

function signatureOf(args: ReplyArgs, identity: Identity) {
  if (!args.includeSignature) {
    return { state: 'not_asked' as const, parts: null }
  }
  if (identity.signature === null) {
    return { state: identity.settingsRead ? ('none_set' as const) : ('unreadable' as const), parts: null }
  }
  const parts = signatureParts(identity.signature)
  return { state: parts === null ? ('unreadable' as const) : ('added' as const), parts }
}

function planned(answered: AnsweredMessage, own: readonly string[]) {
  const named = new Set(
    [answered.from, answered.replyTo, answered.to, answered.cc].flatMap((one) => mailboxes(one).map(addressKey)),
  )
  const mine = new Set(own.map((address) => address.toLowerCase()))
  return (list: Mailbox[]): PlannedRecipient[] =>
    list.map((box) => ({ ...box, onAnswered: named.has(addressKey(box)), own: mine.has(addressKey(box)) }))
}

function answeredView(answered: AnsweredMessage): ReplyView['answered'] {
  const from = mailboxes(answered.from)
  const replyTo = mailboxes(answered.replyTo).map(addressKey)
  const fromKeys = new Set(from.map(addressKey))
  return {
    id: answered.id,
    threadId: answered.threadId,
    from: from[0] ?? null,
    subject: headerSafe(answered.subject),
    date: sentAt(answered.date, answered.internalDate),
    replyToDiffers: replyTo.length > 0 && replyTo.some((one) => !fromKeys.has(one)),
    sentByUser: answered.sentByUser,
  }
}

function recipientsOf(args: ReplyArgs, answered: AnsweredMessage, identity: Identity) {
  if ([args.to, args.cc, args.bcc].some(badAddress)) {
    throw new MailFailure('bad_recipient')
  }
  if (args.bcc.length > 0) {
    throw new MailFailure('bcc_unconfirmed')
  }
  const found = recipients({
    answered,
    ownMessage: answered.sentByUser,
    own: identity.addresses,
    replyAll: args.replyAll,
    explicitOnly: args.tool === 'send_message',
    to: args.to,
    cc: args.cc,
    bcc: args.bcc,
  })
  if (found.to.length + found.cc.length + found.bcc.length === 0) {
    throw new MailFailure('no_recipients')
  }
  return found
}

/** Freezes a plan's objects and arrays; Buffers cannot be frozen and are never handed out. */
function deepFreeze(value: unknown): void {
  if (!Buffer.isBuffer(value) && (isRecord(value) || Array.isArray(value))) {
    Object.values(value as object).forEach(deepFreeze)
    Object.freeze(value)
  }
}

/**
 * The reply Seti would send for the call, without sending it: recipients, subject, threading
 * headers, the new text, signature and quote, the attachments and the raw message itself. No I/O.
 * The plan is frozen, and sending it sends its `message` as built here, so what the user saw is
 * what goes. Throws a MailFailure for a reply Seti must not send.
 */
export async function planReply(args: ReplyArgs, answered: AnsweredMessage, context: PlanContext): Promise<ReplyPlan> {
  const { identity } = context
  const to = recipientsOf(args, answered, identity)
  const own = ownAttachments(args.attachments)
  const text = ownText(args.body, args.htmlBody, new Set(own.flatMap((part) => (part.cid === null ? [] : [part.cid]))))
  const signature = signatureOf(args, identity)
  const line = attribution(answered.from, sentAt(answered.date, answered.internalDate), context.timeZone)
  const quote = quoteOf({ text: answered.text, html: answered.html, images: answered.images, line })
  const parent = inReplyTo(answered.messageId)
  if (parent === null) {
    throw new MailFailure('no_parent_id')
  }
  if (quote === null) {
    throw new MailFailure('no_quote')
  }
  const bodies = replyBodies(text, signature.parts, quote, line)
  const subject = replySubject(answered.subject)
  const parts: PlannedPart[] = [...own, ...quotedAttachments(quote.images)]
  const built = await buildMessage({
    from: identity.from,
    ...to,
    subject,
    inReplyTo: parent,
    references: references(answered),
    ...bodies,
    attachments: parts,
  })
  const toView = planned(answered, identity.addresses)
  const view: ReplyView = {
    answered: answeredView(answered),
    subject,
    subjectReplaced: args.subject !== null && headerSafe(args.subject) !== subject,
    to: toView(to.to),
    cc: toView(to.cc),
    bcc: toView(to.bcc),
    quote: { included: true, length: quote.text.length, clipped: quote.clipped },
    attachments: own.map((part) => part.view),
    signature: signature.state,
    textDerived: text.textDerived,
    size: built.raw.byteLength,
  }
  const plan = { view, message: { ...built, threadId: answered.threadId } }
  deepFreeze(plan)
  return plan
}
