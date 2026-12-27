import { z } from 'zod'

/** Gmail's own message and thread ids: hex, as the API and the connector give them. */
const GMAIL_ID = /^[0-9a-f]{8,32}$/i
const MAX_ADDRESSES = 100

const id = z.string().regex(GMAIL_ID)
const addresses = z.array(z.string().max(320)).max(MAX_ADDRESSES).optional()

/** One attachment as the connector's `Attachment` takes it: base64 content and optional details. */
const attachment = z.object({
  content: z.string(),
  filename: z.string().max(255).optional(),
  mimeType: z.string().max(255).optional(),
  inline: z.boolean().optional(),
  id: z.string().optional(),
})

const common = {
  to: addresses,
  cc: addresses,
  bcc: addresses,
  body: z.string().optional(),
  htmlBody: z.string().optional(),
  attachments: z.array(attachment).max(100).optional(),
  includeSignature: z.boolean().optional(),
}

/** The connector's `reply` arguments. */
export const replySchema = z.object({ ...common, messageId: id, replyAll: z.boolean().optional() })

/** The connector's `send_message` arguments when it names the thread or message it answers. */
const sendSchema = z.object({
  ...common,
  subject: z.string().max(2000).optional(),
  replyToMessageId: id.optional(),
  replyThreadId: id.optional(),
  draftId: z.string().optional(),
})

export type ConnectorAttachment = z.infer<typeof attachment>

/** A threaded reply's arguments, the same for `reply` and a thread-naming `send_message`. */
export interface ReplyArgs {
  tool: 'reply' | 'send_message'
  /** The message answered, when the call names one. */
  messageId: string | null
  /** The thread answered, when a `send_message` names only the thread. */
  threadId: string | null
  to: string[]
  cc: string[]
  bcc: string[]
  body: string | null
  htmlBody: string | null
  attachments: ConnectorAttachment[]
  includeSignature: boolean
  replyAll: boolean
  /** The agent's own subject on `send_message`, which the thread's subject replaces. */
  subject: string | null
}

const text = (value: string | undefined) => (value === undefined || value === '' ? null : value)

function fromCommon(args: z.infer<typeof replySchema> | z.infer<typeof sendSchema>) {
  return {
    to: args.to ?? [],
    cc: args.cc ?? [],
    bcc: args.bcc ?? [],
    body: text(args.body),
    htmlBody: text(args.htmlBody),
    attachments: args.attachments ?? [],
    includeSignature: args.includeSignature === true,
  }
}

/**
 * The call's arguments as a threaded reply, or null when the call is not one Seti composes: a
 * `send_message` that names no thread, sends a stored draft, or arguments of the wrong shape.
 */
export function replyArgs(tool: string, input: unknown): ReplyArgs | null {
  if (tool === 'reply') {
    const parsed = replySchema.safeParse(input)
    if (!parsed.success) {
      return null
    }
    const args = parsed.data
    const replyAll = args.replyAll === true
    return { tool, messageId: args.messageId, threadId: null, replyAll, subject: null, ...fromCommon(args) }
  }
  if (tool !== 'send_message') {
    return null
  }
  const parsed = sendSchema.safeParse(input)
  if (!parsed.success || parsed.data.draftId !== undefined) {
    return null
  }
  const args = parsed.data
  const messageId = args.replyToMessageId ?? null
  const threadId = args.replyThreadId ?? null
  if (messageId === null && threadId === null) {
    return null
  }
  return { tool, messageId, threadId, replyAll: false, subject: text(args.subject), ...fromCommon(args) }
}
