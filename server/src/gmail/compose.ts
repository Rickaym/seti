import MailComposer, { type MailComposerAttachment } from 'nodemailer/lib/mail-composer'
import type { ReplyArgs } from './args.js'
import {
  attribution,
  badAddress,
  inReplyTo,
  recipients,
  references,
  replySubject,
  sentAt,
  type Mailbox,
  type Recipients,
} from './compose-headers.js'
import type { Identity, SignatureState } from './identity.js'
import { MailFailure, type AnsweredMessage, type QuotedImage } from './message.js'
import { headerSafe } from './mime-text.js'
import { replyBodies } from './quote.js'

/** The connector's own limits: 25 MB of attachments; Gmail's: 35 MB for the whole message. */
const MAX_ATTACHMENTS = 25 * 1024 * 1024
const MAX_MESSAGE = 35 * 1024 * 1024
const BASE64 = /^[A-Za-z0-9+/_-]*={0,2}$/
const MIME_TYPE = /^[a-z0-9][\w!#$&^.+-]{0,126}\/[a-z0-9][\w!#$&^.+-]{0,126}$/i

/** What a reply is composed from: the answered message, the call, the user and their zone. */
export interface ComposeInput {
  answered: AnsweredMessage
  args: ReplyArgs
  identity: Identity
  /** The IANA zone the "On ... wrote:" line is written in. */
  timeZone: string
}

/** A composed reply: the raw RFC 822 message and what can be said about it without its content. */
export interface ComposedReply {
  raw: Buffer
  /** The Message-ID Seti gave the reply, which Gmail may keep or replace. */
  messageId: string
  threadId: string
  recipients: Recipients
  signature: SignatureState
  quoted: boolean
  clipped: boolean
  /** Whether the thread's subject replaced a different subject the call gave. */
  subjectReplaced: boolean
  attachments: number
}

/** A file name safe for its header; false for none, so no name is made up. */
function fileName(name: string): string | false {
  const safe = headerSafe(name).slice(0, 255)
  return safe === '' ? false : safe
}

/** The call's attachments as MIME parts; inline ones as `cid:attN` by their position. */
function ownAttachments(list: ReplyArgs['attachments']): MailComposerAttachment[] {
  let total = 0
  return list.map((one, at) => {
    const clean = one.content.replace(/\s+/g, '')
    if (!BASE64.test(clean)) {
      throw new MailFailure('bad_attachment')
    }
    const content = Buffer.from(clean, 'base64')
    total += content.byteLength
    if (total > MAX_ATTACHMENTS) {
      throw new MailFailure('too_large')
    }
    const contentType = MIME_TYPE.test(one.mimeType ?? '') ? (one.mimeType ?? '') : 'application/octet-stream'
    const inline = one.inline === true
    return {
      content,
      contentType,
      filename: fileName(one.filename ?? ''),
      contentDisposition: inline ? 'inline' : 'attachment',
      ...(inline ? { cid: `att${String(at)}` } : {}),
    }
  })
}

const quotedAttachments = (images: QuotedImage[]): MailComposerAttachment[] =>
  images.map((image) => ({
    content: image.content,
    contentType: MIME_TYPE.test(image.contentType) ? image.contentType : 'application/octet-stream',
    filename: fileName(image.filename),
    contentDisposition: 'inline',
    cid: image.cid,
  }))

function signatureState(args: ReplyArgs, identity: Identity): SignatureState {
  if (!args.includeSignature) {
    return 'not_asked'
  }
  if (!identity.settingsRead) {
    return 'unreadable'
  }
  return identity.signature === null ? 'none_set' : 'added'
}

const asHeader = (list: Mailbox[]) => (list.length === 0 ? undefined : list)

/**
 * Builds the raw RFC 822 reply to the answered message from the call's arguments, with no I/O:
 * threading headers, the thread's subject, Gmail's recipients, the new text with the signature
 * and the quoted original, and the attachments. Throws a MailFailure for a reply Seti must not
 * send: no recipient or one that is not an address, an attachment that is not base64, or a size
 * past Gmail's limits.
 */
export async function composeReply({ answered, args, identity, timeZone }: ComposeInput): Promise<ComposedReply> {
  if ([args.to, args.cc, args.bcc].some(badAddress)) {
    throw new MailFailure('bad_recipient')
  }
  const to = recipients({
    answered,
    own: identity.addresses,
    replyAll: args.replyAll,
    explicitOnly: args.tool === 'send_message',
    to: args.to,
    cc: args.cc,
    bcc: args.bcc,
  })
  if (to.to.length + to.cc.length + to.bcc.length === 0) {
    throw new MailFailure('no_recipients')
  }
  const signature = signatureState(args, identity)
  const line = attribution(answered.from, sentAt(answered.date, answered.internalDate), timeZone)
  const bodies = replyBodies(
    { body: args.body, htmlBody: args.htmlBody, signature: signature === 'added' ? identity.signature : null },
    { text: answered.text, html: answered.html, images: answered.images, line },
  )
  const subject = replySubject(answered.subject)
  const parent = inReplyTo(answered.messageId)
  const chain = references(answered)
  const node = new MailComposer({
    ...(identity.from === null
      ? {}
      : { from: { name: headerSafe(identity.from.name), address: headerSafe(identity.from.address) } }),
    to: asHeader(to.to),
    cc: asHeader(to.cc),
    bcc: asHeader(to.bcc),
    subject,
    ...(parent === null ? {} : { inReplyTo: parent }),
    ...(chain.length === 0 ? {} : { references: chain }),
    text: bodies.text,
    html: bodies.html,
    attachments: [...ownAttachments(args.attachments), ...quotedAttachments(bodies.images)],
    newline: 'windows',
    disableFileAccess: true,
    disableUrlAccess: true,
  }).compile()
  node.keepBcc = true
  const messageId = node.messageId()
  const raw = await node.build()
  if (raw.byteLength > MAX_MESSAGE) {
    throw new MailFailure('too_large')
  }
  return {
    raw,
    messageId,
    threadId: answered.threadId,
    recipients: to,
    signature,
    quoted: bodies.quoted,
    clipped: bodies.clipped,
    subjectReplaced: args.subject !== null && headerSafe(args.subject) !== subject,
    attachments: args.attachments.length,
  }
}
