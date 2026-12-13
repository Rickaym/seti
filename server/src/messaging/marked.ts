import {
  mcpToolName,
  messagingCallKind,
  RECOGNITIONS,
  type MarkFields,
  type MarkService,
  type MarkedService,
  type MessagingAdapter,
  type MessagingProfile,
  type MessagingTools,
  type RequestPlain,
  type SendFields,
  type SentPlace,
  type ThreadService,
} from '@seti/shared'
import { plainMcp } from '../policy/plain-mcp.js'
import { oneLineName } from '../policy/plain-message.js'
import { plainReadSend } from '../policy/plain-read-send.js'
import type { ReadMessage, RecipientField } from '../policy/send-reading.js'
import { slackAnswerPlace } from '../slack/sent.js'
import { whatsappChatPlace } from '../threads/whatsapp-send.js'

/** Where a marked server's sends' threads live: Slack's and WhatsApp's sources; mail has none. */
const THREADS: Readonly<Record<MarkService, ThreadService | null>> = {
  slack: 'slack',
  whatsapp: 'whatsapp',
  mail: null,
}

/** The most other arguments a read send shows as facts, as for a server Seti does not know. */
const OTHERS_SHOWN = 6

const isScalar = (value: unknown) => ['string', 'number', 'boolean'].includes(typeof value)
const showable = (value: unknown) => isScalar(value) || (Array.isArray(value) && value.every(isScalar))

function present(input: Record<string, unknown>, field: string | undefined): field is string {
  const value = field === undefined ? undefined : input[field]
  if (typeof value === 'string') {
    return value.trim() !== ''
  }
  return typeof value === 'number' || (Array.isArray(value) && value.length > 0)
}

const textOf = (input: Record<string, unknown>, field: string | undefined): string | null => {
  const value = field === undefined ? undefined : input[field]
  return typeof value === 'string' && value.trim() !== '' ? value : null
}

/** Who a send goes to by the arguments the user named: to and copies, else the thread it is on. */
function recipientsOf(input: Record<string, unknown>, fields: MarkFields, mail: boolean): RecipientField[] {
  const to: RecipientField[] = present(input, fields.recipient) ? [{ field: fields.recipient, role: 'to' }] : []
  const copies: RecipientField[] = mail && present(input, fields.copies) ? [{ field: fields.copies, role: 'cc' }] : []
  if (to.length + copies.length > 0) {
    return [...to, ...copies]
  }
  return present(input, fields.thread) ? [{ field: fields.thread, role: 'on' }] : []
}

/** Why a send shows as written instead of read by the arguments the user named. */
interface Unread {
  read: false
  why: string
}

const unread = (why: string): Unread => ({ read: false, why })

/** A send read by the arguments the user named, or why it shows as written instead. */
function readingOf(input: Record<string, unknown>, fields: MarkFields, service: MarkService): ReadMessage | Unread {
  const body = fields.body
  if (body === undefined) {
    return unread('no argument is named for its message')
  }
  if (textOf(input, body) === null) {
    return unread(`its message argument ${body} is empty or missing`)
  }
  const recipients = recipientsOf(input, fields, service === 'mail')
  if (recipients.length === 0) {
    return unread('it names no recipient or thread in the arguments named for them')
  }
  const subject = service === 'mail' ? (fields.subject ?? null) : null
  const used = new Set([body, subject, ...recipients.map((one) => one.field)])
  const others = Object.keys(input).filter((key) => !used.has(key) && input[key] !== undefined)
  const hidden = others.find((key) => !showable(input[key]))
  if (hidden !== undefined) {
    return unread(`the argument ${hidden} holds more than plain values`)
  }
  if (others.length > OTHERS_SHOWN) {
    return unread('it has more arguments than the request can show')
  }
  return { read: true, body, html: null, subject, recipients, others, max: null }
}

/**
 * A call of a marked server in plain words. A tool sorted as a send, or not sorted at all, reads
 * as a send by the arguments the user named, else as written with Send; any other is the generic
 * form. None is ever quick, so a notification never answers it with one tap.
 */
function markedWords(profile: MessagingProfile, fields: MarkFields, tool: string, input: Record<string, unknown>) {
  const generic = plainMcp(tool, input)
  const sorted = messagingCallKind(profile.tools, mcpToolName(tool) ?? '')
  if (sorted !== null && sorted !== 'send') {
    return generic === null ? null : { ...generic, quick: false }
  }
  const service = profile.service.slice('marked-'.length) as MarkService
  const lead =
    sorted === null ? 'You have not sorted this tool yet, so it waits as a send' : 'You sorted this as a send'
  const reading = readingOf(input, fields, service)
  if (reading.read) {
    return { ...plainReadSend(tool, input, reading), reading: `${lead}; read by the arguments you named` }
  }
  return generic === null
    ? null
    : { ...generic, quick: false, sends: true, reading: `${lead}; shown as written: ${reading.why}` }
}

function sendFieldsOf(input: Record<string, unknown>, fields: MarkFields, mail: boolean): SendFields {
  const text = textOf(input, fields.body)
  const subject = mail ? textOf(input, fields.subject) : null
  const copies = mail && fields.copies !== undefined ? input[fields.copies] : undefined
  const listed = (Array.isArray(copies) ? copies : [copies]).filter((one): one is string => typeof one === 'string')
  return {
    recipient: textOf(input, fields.recipient),
    thread: textOf(input, fields.thread),
    body: text === null || fields.body === undefined ? null : { field: fields.body, text },
    ...(subject === null ? {} : { subject }),
    ...(listed.length === 0 ? {} : { copies: listed }),
  }
}

/** Where a send the user sorted as one put its message, by the target service's own answer. */
function sentPlace(service: MarkService, fields: MarkFields, input: Record<string, unknown>, result: string) {
  if (service === 'slack') {
    const thread = textOf(input, fields.thread)
    return slackAnswerPlace(thread === null ? {} : { thread_ts: thread }, result)
  }
  if (service === 'whatsapp' && fields.recipient !== undefined) {
    return whatsappChatPlace(input[fields.recipient], input, result)
  }
  return null
}

/**
 * The adapter of a server the user treats as Slack, mail or WhatsApp, from their mark: the tools
 * as they sorted them, every other tool a send, the send card from the arguments they named, and
 * threads followed only where the target service's own answer places a send they sorted as one.
 */
export function markedAdapter(service: MarkService, tools: MessagingTools, fields: MarkFields): MessagingAdapter {
  const marked: MarkedService = `marked-${service}`
  const profile: MessagingProfile = {
    service: marked,
    label: RECOGNITIONS[marked].label,
    threadService: THREADS[service],
    proof: { kind: 'marked' },
    tools,
    sortedBy: 'user',
  }
  return {
    ...profile,
    sendFields: (input) => sendFieldsOf(input, fields, service === 'mail'),
    namesIn: () => [],
    display: (id, name) => oneLineName(name ?? id),
    words: async ({ tool, input }): Promise<RequestPlain | null> =>
      Promise.resolve(markedWords(profile, fields, tool, input)),
    summary: async () => Promise.resolve(null),
    sentIn: (tool, input, result): SentPlace | null =>
      messagingCallKind(tools, tool) === 'send' ? sentPlace(service, fields, input, result) : null,
  }
}
