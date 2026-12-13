import { isRecord } from '@seti/shared'

/** One argument a tool declares, or one a call carries when Seti has not seen the declaration. */
export interface DeclaredProperty {
  name: string
  description: string
  /** JSON Schema types it takes, such as `string` or `array`; an array's item types follow `[]`. */
  types: string[]
  /** The most characters a text argument takes, where the schema says. */
  maxLength: number | null
}

/** What an argument is to a send: its message, its HTML, its subject, who gets it, or other. */
export type FieldRole = 'body' | 'html' | 'subject' | 'to' | 'cc' | 'bcc' | 'on' | 'other'

/** Words of a name in snake case: `toRecipients`, `to-recipients` and `to_recipients` match. */
export const snakeName = (name: string): string =>
  name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .toLowerCase()

const words = (...list: string[]): ReadonlySet<string> => new Set(list)

/** The last word of a message argument's name: `message`, `text`, `email_body`, `commentText`. */
const BODY = words('body', 'message', 'text', 'content', 'comment', 'markdown', 'msg')
const SUBJECT = words('subject', 'title')
/** Words that name a sender, a reply address or a filter, never who receives a send. */
const NOT_RECIPIENT = words(
  'from',
  'sender',
  'account',
  'author',
  'reply',
  'query',
  'filter',
  'search',
  'limit',
  'before',
  'after',
  'since',
  'until',
  'type',
  'format',
  'kind',
  'mode',
  'status',
)
/** Words that name who receives a send wherever they stand in the name. */
const TO = words(
  'to',
  'recipient',
  'recipients',
  'phone',
  'jid',
  'chat',
  'channel',
  'conversation',
  'room',
  'dm',
  'peer',
  'destination',
  'contact',
  'space',
  'invitee',
  'invitees',
  'participant',
  'participants',
  'member',
  'members',
  'attendee',
  'attendees',
  'audience',
)
/** Names of a recipient whose words are too common to count inside a longer name. */
const TO_NAMES = words(
  'number',
  'user',
  'users',
  'user_id',
  'user_ids',
  'user_name',
  'group',
  'groups',
  'group_id',
  'group_ids',
  'group_jid',
  'target',
  'target_id',
  'handle',
  'email',
  'emails',
  'address',
  'addresses',
  'email_address',
  'email_addresses',
)
/** Words that name what a send is posted on, such as an issue or a thread. */
const ON = words('issue', 'ticket', 'task', 'pr', 'post', 'page', 'card', 'thread', 'story', 'item', 'discussion')
/** Names of the message a send answers. */
const ON_NAMES = words('message_id', 'message_ids', 'email_id', 'email_ids', 'mail_id')

const hasWord = (name: string, set: ReadonlySet<string>) => name.split('_').some((word) => set.has(word))

const lastWord = (name: string) => name.split('_').at(-1) ?? ''

const takes = (property: DeclaredProperty, type: string) => property.types.includes(type)

const isText = (property: DeclaredProperty) => takes(property, 'string')

/** Text, a number, or a list of either: what can name a recipient. */
const namesSomeone = (property: DeclaredProperty) =>
  ['string', 'number', 'integer', 'array[]string', 'array[]number', 'array[]integer'].some((type) =>
    takes(property, type),
  )

function recipientRole(name: string): FieldRole {
  if (hasWord(name, NOT_RECIPIENT)) {
    return 'other'
  }
  if (hasWord(name, words('bcc'))) {
    return 'bcc'
  }
  if (hasWord(name, words('cc'))) {
    return 'cc'
  }
  if (hasWord(name, TO) || TO_NAMES.has(name)) {
    return 'to'
  }
  return hasWord(name, ON) || ON_NAMES.has(name) ? 'on' : 'other'
}

/** What an argument is to a send, by its name and the type it takes. */
export function roleOf(property: DeclaredProperty): FieldRole {
  const name = snakeName(property.name)
  if (hasWord(name, words('html'))) {
    return isText(property) ? 'html' : 'other'
  }
  if (BODY.has(lastWord(name))) {
    return isText(property) ? 'body' : 'other'
  }
  if (SUBJECT.has(lastWord(name))) {
    return isText(property) ? 'subject' : 'other'
  }
  return namesSomeone(property) ? recipientRole(name) : 'other'
}

/** Descriptions that say the argument holds the message: "The text to send", "Email body". */
const SAYS_BODY = [
  /\b(?:message|email|mail|sms|comment|reply|post)\s+(?:body|text|content)\b/i,
  /\b(?:body|text|content)\s+of\s+the\s+(?:message|email|mail|sms|comment|reply|post)\b/i,
  /\b(?:text|message)\s+to\s+send\b/i,
]

/** Whether an argument's own description says it holds the message. */
export const saysBody = (property: DeclaredProperty) => SAYS_BODY.some((pattern) => pattern.test(property.description))

function typesOf(schema: Record<string, unknown>): string[] {
  const raw = schema.type
  const listed: unknown[] = Array.isArray(raw) ? raw : [raw]
  const own = listed.filter((one): one is string => typeof one === 'string')
  const alternatives = [schema.anyOf, schema.oneOf].flatMap((list) =>
    Array.isArray(list) ? list.filter(isRecord).flatMap(typesOf) : [],
  )
  const items = isRecord(schema.items) ? typesOf(schema.items).map((type) => `array[]${type}`) : []
  return [...new Set([...own, ...alternatives, ...items])]
}

/** The arguments a JSON Schema declares, or null when it is not an object schema with properties. */
export function declaredProperties(schema: unknown): DeclaredProperty[] | null {
  if (!isRecord(schema) || !isRecord(schema.properties)) {
    return null
  }
  return Object.entries(schema.properties).map(([name, value]) => {
    const one = isRecord(value) ? value : {}
    return {
      name,
      description: typeof one.description === 'string' ? one.description : '',
      types: typesOf(one),
      maxLength: typeof one.maxLength === 'number' && one.maxLength > 0 ? one.maxLength : null,
    }
  })
}

function valueTypes(value: unknown): string[] {
  if (Array.isArray(value)) {
    const items = [...new Set(value.map((item) => typeof item))]
    return ['array', ...items.map((type) => `array[]${type}`)]
  }
  if (value === null) {
    return ['null']
  }
  return [typeof value === 'object' ? 'object' : typeof value]
}

/** The arguments a call carries, as Seti reads them when it has not seen the tool declared. */
export const carriedProperties = (input: Record<string, unknown>): DeclaredProperty[] =>
  Object.entries(input).map(([name, value]) => ({ name, description: '', types: valueTypes(value), maxLength: null }))
