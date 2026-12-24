import MailComposer from 'nodemailer/lib/mail-composer'
import type { Mailbox } from './addresses.js'
import type { PlannedPart } from './attachments.js'
import { MailFailure } from './message.js'
import { headerSafe } from './mime-text.js'

/** Gmail's limit for the whole message. */
const MAX_MESSAGE = 35 * 1024 * 1024

/** The parts of a reply, each already made safe by the plan. */
export interface MessageParts {
  from: Mailbox | null
  to: Mailbox[]
  cc: Mailbox[]
  bcc: Mailbox[]
  subject: string
  inReplyTo: string | null
  references: string[]
  text: string
  html: string
  attachments: PlannedPart[]
}

const asHeader = (list: Mailbox[]) => (list.length === 0 ? undefined : list)

/**
 * The raw RFC 822 message from its parts, built with nodemailer's composer only: no SMTP, no
 * file or URL reads. Refuses a message over Gmail's 35 MB.
 */
export async function buildMessage(parts: MessageParts): Promise<{ raw: Buffer; messageId: string }> {
  const { from } = parts
  const node = new MailComposer({
    ...(from === null ? {} : { from: { name: headerSafe(from.name), address: headerSafe(from.address) } }),
    to: asHeader(parts.to),
    cc: asHeader(parts.cc),
    bcc: asHeader(parts.bcc),
    subject: parts.subject,
    ...(parts.inReplyTo === null ? {} : { inReplyTo: parts.inReplyTo }),
    ...(parts.references.length === 0 ? {} : { references: parts.references }),
    text: parts.text,
    html: parts.html,
    attachments: parts.attachments.map((part) => ({
      content: part.content,
      contentType: part.contentType,
      filename: part.filename,
      contentDisposition: part.cid === null ? 'attachment' : 'inline',
      ...(part.cid === null ? {} : { cid: part.cid }),
    })),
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
  return { raw, messageId }
}
