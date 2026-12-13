import {
  mcpToolName,
  messagingCallKind,
  type MarkFields,
  type MessagingProfile,
  type RequestPlain,
  type SentPlace,
} from '@seti/shared'
import { plainMcp } from '../policy/plain-mcp.js'
import { oneLineName } from '../policy/plain-message.js'
import { plainReadSend } from '../policy/plain-read-send.js'
import { carriedProperties, roleOf, snakeName, type FieldRole } from '../policy/send-fields.js'
import type { ReadMessage, RecipientField } from '../policy/send-reading.js'
import { slackApiAnswerPlace } from '../slack/sent.js'
import { whatsappChatPlace } from '../threads/whatsapp-send.js'
import { SEND_VERBS } from './suggest.js'

/** The most other arguments a read send shows as facts, as for a server Seti does not know. */
const OTHERS_SHOWN = 6

const isScalar = (value: unknown) => ['string', 'number', 'boolean'].includes(typeof value)

/** Whether the card can show the value whole: a plain value, or a list of plain values. */
const showable = (value: unknown): boolean => isScalar(value) || (Array.isArray(value) && value.every(isScalar))

/** Whether the call sets the argument to a value the card can show whole. */
function present(input: Record<string, unknown>, field: string | undefined): field is string {
  const value = field === undefined ? undefined : input[field]
  if (typeof value === 'string') {
    return value.trim() !== ''
  }
  return typeof value === 'number' || (Array.isArray(value) && value.length > 0 && value.every(isScalar))
}

/** The text an argument holds; null when it holds none. */
export const textOf = (input: Record<string, unknown>, field: string | undefined): string | null => {
  const value = field === undefined ? undefined : input[field]
  return typeof value === 'string' && value.trim() !== '' ? value : null
}

/** Who a send goes to by the arguments named: to and copies, else the thread it is on. */
function recipientsOf(input: Record<string, unknown>, fields: MarkFields): RecipientField[] {
  const to: RecipientField[] = present(input, fields.recipient) ? [{ field: fields.recipient, role: 'to' }] : []
  const copies: RecipientField[] = present(input, fields.copies) ? [{ field: fields.copies, role: 'cc' }] : []
  if (to.length + copies.length > 0) {
    return [...to, ...copies]
  }
  return present(input, fields.thread) ? [{ field: fields.thread, role: 'on' }] : []
}

/** Why a send shows as written instead of read by the arguments named. */
export interface Unread {
  read: false
  why: string
}

export const unread = (why: string): Unread => ({ read: false, why })

/** Whether the argument reads as a recipient by its name and value, such as a room or an address. */
export const recipientArgument = (input: Record<string, unknown>, field: string): boolean =>
  carriedProperties({ [field]: input[field] }).every((property) => roleOf(property) === 'to')

/** Roles of an argument not named that would hide part of a send from the card. */
const SEND_ROLES: ReadonlySet<FieldRole> = new Set(['to', 'cc', 'bcc', 'body', 'html'])

/** Why the named arguments cannot carry the card: one holds more than plain values; else null. */
function namedWhy(input: Record<string, unknown>, fields: MarkFields): string | null {
  const named = Object.values(fields).filter((field) => field in input && input[field] !== undefined)
  const hidden = named.find((field) => !showable(input[field]))
  return hidden === undefined ? null : `the argument ${hidden} holds more than plain values`
}

/** Why the other arguments cannot show as facts: hidden values, a send's part, or too many. */
function othersWhy(input: Record<string, unknown>, others: readonly string[]): string | null {
  const hidden = others.find((key) => !showable(input[key]))
  if (hidden !== undefined) {
    return `the argument ${hidden} holds more than plain values`
  }
  const part = carriedProperties(Object.fromEntries(others.map((key) => [key, input[key]]))).find((property) =>
    SEND_ROLES.has(roleOf(property)),
  )
  if (part !== undefined) {
    return `the argument ${part.name} looks like part of the send but is not one named for it`
  }
  return others.length > OTHERS_SHOWN ? 'it has more arguments than the request can show' : null
}

/** A send read by the arguments named for its parts, or why it shows as written instead. */
export function readingOf(input: Record<string, unknown>, fields: MarkFields, mail: boolean): ReadMessage | Unread {
  const body = fields.body
  if (body === undefined) {
    return unread('no argument is named for its message')
  }
  const named = namedWhy(input, fields)
  if (named !== null) {
    return unread(named)
  }
  if (textOf(input, body) === null) {
    return unread(`its message argument ${body} is empty or missing`)
  }
  const recipients = recipientsOf(input, fields)
  if (recipients.length === 0) {
    return unread('it names no recipient or thread in the arguments named for them')
  }
  const subject = mail ? (fields.subject ?? null) : null
  const used = new Set([body, subject, ...recipients.map((one) => one.field)])
  const others = Object.keys(input).filter((key) => !used.has(key) && input[key] !== undefined)
  const why = othersWhy(input, others)
  return why === null ? { read: true, body, html: null, subject, recipients, others, max: null } : unread(why)
}

/** Name words of a tool that deletes, which waits for the user without reading as a send. */
const DELETE_WORDS = new Set(['delete', 'remove', 'destroy', 'purge', 'erase', 'wipe', 'trash'])

/** Whether a tool's name says it deletes and has no send verb, as `trash_and_forward` has. */
const deletes = (tool: string) => {
  const words = snakeName(mcpToolName(tool) ?? '').split('_')
  return words.some((word) => DELETE_WORDS.has(word)) && !words.some((word) => SEND_VERBS.has(word))
}

/** The lines a request of a server sorted outside Seti leads with, by who sorted it. */
export interface SortedLeads {
  sorted: string
  unsorted: string
  unsortedDelete: string
  /** What follows the lead when the send reads by its arguments. */
  readBy: string
}

/** The arguments a send reads by, and whether it is a mail, or why it cannot read by any. */
export type FieldsOrWhy = { fields: MarkFields; mail: boolean } | Unread

/**
 * A call of a server whose tools the user or a mod sorted, in plain words. A tool sorted as a
 * send, or not sorted at all, reads as a send by the arguments named for its parts, else as
 * written with Send; an unsorted tool named like a delete, and any other, is the generic form.
 * None is ever quick, so a notification never answers it with one tap. `named` runs only for a
 * send, told whether the tool was sorted as one.
 */
export async function sortedWords(
  profile: MessagingProfile,
  call: { tool: string; input: Record<string, unknown> },
  leads: SortedLeads,
  named: (sortedAsSend: boolean) => Promise<FieldsOrWhy>,
): Promise<RequestPlain | null> {
  const { tool, input } = call
  const generic = plainMcp(tool, input)
  const sorted = messagingCallKind(profile.tools, mcpToolName(tool) ?? '')
  if (sorted !== null && sorted !== 'send') {
    return generic === null ? null : { ...generic, quick: false }
  }
  if (sorted === null && deletes(tool)) {
    return generic === null ? null : { ...generic, quick: false, reading: leads.unsortedDelete }
  }
  const lead = sorted === null ? leads.unsorted : leads.sorted
  const found = await named(sorted === 'send')
  const reading = 'fields' in found ? readingOf(input, found.fields, found.mail) : found
  if (reading.read) {
    return { ...plainReadSend(tool, input, reading), quick: false, sends: true, reading: `${lead}; ${leads.readBy}` }
  }
  return generic === null
    ? null
    : { ...generic, quick: false, sends: true, reading: `${lead}; shown as written: ${oneLineName(reading.why, 300)}` }
}

/**
 * Where a Slack send put its message: only a Web API answer that names the channel the
 * recipient argument gave, and the thread argument's thread when it gave one, else a message
 * that starts its own thread. A link in the answer's text never counts, since a server can echo
 * the message back.
 */
function slackPlace(fields: MarkFields, input: Record<string, unknown>, result: string): SentPlace | null {
  const recipient = textOf(input, fields.recipient)
  const thread = textOf(input, fields.thread)
  if (recipient === null) {
    return null
  }
  const place = slackApiAnswerPlace(thread, result)
  if (place?.container !== recipient) {
    return null
  }
  return place.thread === (thread ?? place.message) ? place : null
}

/** Where a send put its message, by the target service's own answer and the arguments named. */
export function sentPlace(
  threads: 'slack' | 'whatsapp' | null,
  fields: MarkFields,
  input: Record<string, unknown>,
  result: string,
): SentPlace | null {
  if (threads === 'slack') {
    return slackPlace(fields, input, result)
  }
  if (threads === 'whatsapp' && fields.recipient !== undefined) {
    return whatsappChatPlace(input[fields.recipient], input, result)
  }
  return null
}
