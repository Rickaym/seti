import { mcpNameKind } from '../outward.js'
import {
  carriedProperties,
  declaredProperties,
  roleOf,
  saysBody,
  snakeName,
  type DeclaredProperty,
  type FieldRole,
} from './send-fields.js'

/** What Seti knows of an MCP tool it does not recognise: what the server listed for it. */
export interface ToolDeclaration {
  /** The tool's own name, without its server. */
  name: string
  description: string
  /** Whether the server marks the tool read-only; null when Seti has not seen it listed. */
  readOnly: boolean | null
  /** The tool's input schema as the server listed it; null when Seti has not seen it. */
  schema: unknown
  /** Whether a probe or a listing named the tool, so the fields above are the server's own. */
  seen: boolean
}

/** An argument that names who gets a send, and how. */
export interface RecipientField {
  field: string
  role: 'to' | 'cc' | 'bcc' | 'on'
}

/** A call read as a message: the arguments that hold its text, recipients and subject. */
export interface ReadMessage {
  read: true
  body: string
  html: string | null
  /** The subject argument, set or declared; null when the tool has none. */
  subject: string | null
  recipients: RecipientField[]
  /** The call's other arguments, which the request shows as facts. */
  others: string[]
  /** The most characters the message takes, where the schema says. */
  max: number | null
}

/** A call not read as a message, and why when the reading got partway; null when it did not. */
interface NotMessage {
  read: false
  why: string | null
}

export type SendReading = ReadMessage | NotMessage

/** Name words that say a tool sends to people. A draft only saves, so it never counts. */
const SEND_WORDS = new Set([
  'send',
  'post',
  'reply',
  'respond',
  'forward',
  'message',
  'comment',
  'notify',
  'dm',
  'sms',
  'mms',
  'email',
  'mail',
])
/** First words of a description that says the tool sends: "Sends a message", "Post a comment". */
const SAYS_SENDS = new Set([
  ...['send', 'post', 'reply', 'respond', 'forward', 'message', 'email', 'mail', 'text', 'dm', 'comment'].flatMap(
    (verb) => [verb, `${verb}s`],
  ),
  'replies',
  'notify',
  'notifies',
])
/** The most other arguments a read message shows as facts. */
const OTHERS_SHOWN = 6

/** Whether the tool says it sends: by a send word in its name that is no read, or its description. */
export function saysItSends(declaration: Pick<ToolDeclaration, 'name' | 'description'>): boolean {
  const words = snakeName(declaration.name).split('_')
  if (words.includes('draft')) {
    return false
  }
  const named = words.some((word) => SEND_WORDS.has(word)) && mcpNameKind(declaration.name) !== 'read'
  const [first = ''] = declaration.description
    .trim()
    .toLowerCase()
    .split(/[^a-z]+/)
  return named || SAYS_SENDS.has(first)
}

/** The tool's declared arguments, then any the call carries that the declaration leaves out. */
function propertiesOf(declaration: ToolDeclaration, input: Record<string, unknown>): DeclaredProperty[] {
  const declared = declaredProperties(declaration.schema) ?? []
  const names = new Set(declared.map((property) => property.name))
  return [...declared, ...carriedProperties(input).filter((property) => !names.has(property.name))]
}

const present = (input: Record<string, unknown>, name: string) => {
  const value = input[name]
  if (typeof value === 'string') {
    return value.trim() !== ''
  }
  return typeof value === 'number' || (Array.isArray(value) && value.length > 0)
}

const isScalar = (value: unknown) => ['string', 'number', 'boolean'].includes(typeof value)

/** Whether a fact line can show the value whole: text, a number, a flag, or a list of them. */
const showable = (value: unknown) => isScalar(value) || (Array.isArray(value) && value.every(isScalar))

/** What a step of the reading found, and why the reading stops there; null when it goes on. */
interface Found<T> {
  found: T
  why: string | null
}

/** The one argument that holds the message, or why none or several do. */
function bodyOf(properties: DeclaredProperty[], input: Record<string, unknown>): Found<string | null> {
  const sent = properties.filter(
    (property) => typeof input[property.name] === 'string' && present(input, property.name),
  )
  const named = sent.filter((property) => roleOf(property) === 'body')
  const candidates =
    named.length > 0 ? named : sent.filter((property) => saysBody(property) && roleOf(property) === 'other')
  if (candidates.length <= 1) {
    return { found: candidates[0]?.name ?? null, why: null }
  }
  const described = candidates.filter(saysBody)
  if (described.length === 1) {
    return { found: described[0]?.name ?? null, why: null }
  }
  return {
    found: null,
    why: `several arguments could hold the message: ${candidates.map((one) => one.name).join(', ')}`,
  }
}

/** The arguments that name who gets it, `on` ones only when nothing says to whom. */
function recipientsOf(roles: Map<string, FieldRole>, input: Record<string, unknown>): RecipientField[] {
  const found = [...roles.entries()].flatMap(([field, role]): RecipientField[] =>
    role === 'to' || role === 'cc' || role === 'bcc' || role === 'on' ? [{ field, role }] : [],
  )
  const given = found.filter((one) => present(input, one.field))
  const direct = given.filter((one) => one.role !== 'on')
  return direct.length > 0 ? direct : given.filter((one) => one.role === 'on').slice(0, 1)
}

/** Why the reading stops partway, from the three signs: it says it sends, a message, a recipient. */
function partWhy(sends: boolean, body: boolean, recipient: boolean): string | null {
  const signs = [sends, body, recipient].filter(Boolean).length
  if (signs !== 2) {
    return null
  }
  if (!sends) {
    return 'its name and description do not say it sends'
  }
  return body ? 'no argument names who receives it' : 'no argument holds the message'
}

/** The call's other arguments, or why one of them cannot show as a fact. */
function othersOf(input: Record<string, unknown>, used: ReadonlySet<string>): Found<string[]> {
  const others = Object.keys(input).filter((key) => !used.has(key) && input[key] !== undefined)
  const hidden = others.find((key) => !showable(input[key]))
  if (hidden !== undefined) {
    return { found: others, why: `the argument ${hidden} holds more than plain values` }
  }
  return { found: others, why: others.length > OTHERS_SHOWN ? 'it has more arguments than the request can show' : null }
}

/** The first argument of a role the call sets, or else the one the tool declares. */
function fieldOf(properties: DeclaredProperty[], roles: Map<string, FieldRole>, role: FieldRole, input: object) {
  const all = properties.filter((property) => roles.get(property.name) === role)
  return (all.find((property) => property.name in input) ?? all[0])?.name ?? null
}

/**
 * Reads a call of a tool Seti does not recognise as a message to people, from what the tool
 * declares and what the call sets. It reads one only when the server does not mark the tool
 * read-only, the tool's name or description says it sends, exactly one text argument holds the
 * message, at least one argument the call sets names who receives it, and every other argument
 * shows whole on one line. The reading only words a held call; it never decides one.
 */
export function readSend(declaration: ToolDeclaration, input: Record<string, unknown>): SendReading {
  if (declaration.readOnly === true) {
    return { read: false, why: null }
  }
  const properties = propertiesOf(declaration, input)
  const roles = new Map(properties.map((property) => [property.name, roleOf(property)]))
  const sends = saysItSends(declaration)
  const { found: body, why: several } = bodyOf(properties, input)
  const recipients = recipientsOf(roles, input)
  if (several !== null) {
    return { read: false, why: sends ? several : null }
  }
  if (!sends || body === null || recipients.length === 0) {
    return { read: false, why: partWhy(sends, body !== null, recipients.length > 0) }
  }
  const html = fieldOf(properties, roles, 'html', input)
  const subject = fieldOf(properties, roles, 'subject', input)
  const used = new Set([body, ...recipients.map((one) => one.field), ...[html, subject].filter((one) => one !== null)])
  const { found: others, why } = othersOf(input, used)
  if (why !== null) {
    return { read: false, why }
  }
  const max = properties.find((property) => property.name === body)?.maxLength ?? null
  return { read: true, body, html: html !== null && html in input ? html : null, subject, recipients, others, max }
}

/**
 * Whether a tool declares a send without a call to read: a probe or a listing named it, the
 * server does not mark it read-only, its name or description says it sends, and its schema, where
 * Seti has one, declares a message argument and a recipient.
 */
export function declaresSend(declaration: ToolDeclaration): boolean {
  if (!declaration.seen || declaration.readOnly === true || !saysItSends(declaration)) {
    return false
  }
  const properties = declaredProperties(declaration.schema)
  if (properties === null) {
    return true
  }
  const roles = properties.map(roleOf)
  return roles.includes('body') && roles.some((role) => role === 'to' || role === 'on')
}
