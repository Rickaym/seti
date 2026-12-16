import { plainLine, serverDisplayName, withoutHidden, type PlainEmail, type RequestPlain } from '@seti/shared'
import { toolAction } from '../outward-detail.js'
import { actionWords, plainMcp } from './plain-mcp.js'
import { shownMessage } from './plain-message.js'
import { snakeName } from './send-fields.js'
import { readSend, type ReadMessage, type RecipientField, type ToolDeclaration } from './send-reading.js'

/** The most characters an edited message may have when the tool's schema sets no limit. */
const MESSAGE_MAX = 100_000

const textsOf = (value: unknown): string[] =>
  (Array.isArray(value) ? value : [value]).flatMap((one) =>
    typeof one === 'string' || typeof one === 'number' ? [String(one)] : [],
  )

/** Each address an email argument holds: a list, or one text of several split at commas. */
const addressesOf = (value: unknown): string[] =>
  textsOf(value)
    .flatMap((text) => text.split(/[,;]/))
    .map((text) => text.trim())
    .filter((text) => text !== '')

function factOf(rawKey: string, value: unknown): string {
  const key = plainLine(rawKey, 40)
  const text = textsOf(value).join(', ')
  return typeof value === 'boolean' ? `${key}: ${String(value)}` : `${key}: "${plainLine(text, 40)}"`
}

/** An argument that only says how the text is formatted, such as `parse_mode` or `content_type`. */
const FORMAT_ARG = /^(?:(?:parse|content|text|body|message|markup|mime)_(?:format|mode|type)|format|markup)$/

/** The other arguments as facts, and those that only set the text's format apart as its format. */
function factsOf(keys: readonly string[], input: Record<string, unknown>) {
  const formats = keys.filter((key) => FORMAT_ARG.test(snakeName(key)))
  const facts = keys.filter((key) => !formats.includes(key))
  const line = (some: string[]) => some.map((key) => factOf(key, input[key])).join(', ')
  return { facts: line(facts), format: formats.length === 0 ? {} : { format: line(formats) } }
}

/** Who the send goes to, as a line: the first recipient, then how many others. */
function whoOf(recipients: readonly RecipientField[], input: Record<string, unknown>) {
  const all = recipients.flatMap((one) => textsOf(input[one.field]))
  const first = plainLine(all[0] ?? '', 60)
  const rest = all.length - 1
  const others = rest === 1 ? 'other' : 'others'
  const more = rest > 0 ? ` and ${String(rest)} ${others}` : ''
  const on = recipients.every((one) => one.role === 'on')
  return { line: `${on ? 'on' : 'to'} ${first}${more}`, hid: all.some((text) => withoutHidden(text).hid) }
}

/** An email's header when the send has a subject and goes to an address; null for any other. */
function emailOf(reading: ReadMessage, input: Record<string, unknown>): PlainEmail | null {
  const of = (role: RecipientField['role']) =>
    reading.recipients.filter((one) => one.role === role).flatMap((one) => addressesOf(input[one.field]))
  const mailed = [...of('to'), ...of('cc'), ...of('bcc')].some((address) => address.includes('@'))
  if (reading.subject === null || !mailed) {
    return null
  }
  const subject = input[reading.subject]
  return {
    to: [...of('to'), ...of('on')],
    cc: of('cc'),
    bcc: of('bcc'),
    subject: typeof subject === 'string' ? plainLine(subject, 300) : '',
    thread: null,
    answered: null,
    attachments: [],
    signature: false,
  }
}

/**
 * A call Seti read as a message to people, in the plain words of a recognised send: who it goes
 * to on the server as the user knows it, its message to edit in place, an email's header when it
 * has a subject, every other argument as a fact, and a line that says how Seti read it.
 */
export function plainReadSend(tool: string, input: Record<string, unknown>, reading: ReadMessage): RequestPlain {
  const [, server = '', ...rest] = tool.split('__')
  const action = actionWords(toolAction(server, rest.join('__')))
  const who = whoOf(reading.recipients, input)
  const message = shownMessage(String(input[reading.body]))
  const subject = reading.subject === null ? '' : textsOf(input[reading.subject]).join('')
  const keysHid = Object.keys(input).some((key) => withoutHidden(key).hid)
  const hid = who.hid || message.hid || withoutHidden(subject).hid || keysHid
  const email = emailOf(reading, input)
  const titled = email === null && reading.subject !== null && reading.subject in input ? [reading.subject] : []
  const { facts, format } = factsOf([...titled, ...reading.others], input)
  const notes = [
    facts,
    hid ? 'Hidden characters removed here' : '',
    message.cut ? 'The text is cut here; Details has all of it' : '',
  ].filter((note) => note !== '')
  return {
    actions: [{ text: `${action} ${who.line} in ${serverDisplayName(server)}`, title: null, quoted: false }],
    note: notes.length === 0 ? null : notes.join('. '),
    warn: hid,
    quick: false,
    message: message.text,
    sends: true,
    edit: {
      field: reading.body,
      max: reading.max ?? MESSAGE_MAX,
      broadcasts: false,
      subject: email === null ? null : reading.subject,
      html: reading.html,
      simplifies: reading.html !== null,
    },
    email,
    others: 0,
    steps: null,
    accounted: true,
    reading: `Read as a message ${who.line}; Seti does not know this server`,
    ...format,
  }
}

/**
 * A call of a server Seti does not recognise: read as a message where its declaration and
 * arguments say so with confidence, else the generic form marked unrecognised, with a line on why
 * when the reading stopped partway.
 */
export function plainUnknown(
  tool: string,
  input: Record<string, unknown>,
  declaration: ToolDeclaration,
): RequestPlain | null {
  const reading = readSend(declaration, input)
  if (reading.read) {
    return plainReadSend(tool, input, reading)
  }
  const generic = plainMcp(tool, input)
  if (generic === null) {
    return null
  }
  const why = reading.why === null ? {} : { reading: `${UNREAD}${plainLine(reading.why, 300)}` }
  return { ...generic, unrecognised: true, ...why }
}

const UNREAD = 'Seti does not know this server and did not read this as a message: '
