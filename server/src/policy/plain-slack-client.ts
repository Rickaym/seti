import {
  notifiesEveryone,
  readableSlack,
  type KeepBreaks,
  type MessageEdit,
  type MessagingTools,
  type RequestPlain,
} from '@seti/shared'
import { oneLineName, shownMessage } from './plain-message.js'
import { MESSAGE_MAX, readableBroadcasts, SLACK_ID, slackDisplay, TS } from './plain-slack.js'
import { slackMarkdown } from './slack-markdown.js'

/**
 * The tools a stdio server must offer before the user can mark it as their Slack: those of the
 * slack-mcp-server package, which acts with the user's own Slack token.
 */
export const SLACK_CLIENT_SIGNATURE = ['channels_list', 'conversations_history', 'conversations_add_message']

type Kind = 'send' | 'react' | 'unreact'

const CHANNEL_NAME = /^#[\p{L}\p{N}_.-]{1,80}$/u
const PERSON_NAME = /^@[\p{L}\p{N}_.-]{1,80}$/u
const EMOJI = /^[a-z0-9_+'-]{1,64}(?:::skin-tone-[2-6])?$/
const CONTENT_TYPES: ReadonlySet<unknown> = new Set(['text/plain', 'text/markdown'])

const isString = (value: unknown) => typeof value === 'string'
const isTs = (value: unknown) => typeof value === 'string' && TS.test(value)
const isDestination = (value: unknown) =>
  typeof value === 'string' && (SLACK_ID.test(value) || CHANNEL_NAME.test(value) || PERSON_NAME.test(value))

type Check = (value: unknown) => boolean

const REACTION: Readonly<Record<string, Check>> = {
  channel_id: isDestination,
  timestamp: isTs,
  emoji: (value) => typeof value === 'string' && EMOJI.test(value),
}

interface ClientTool {
  kind: Kind
  /** Every argument Seti accounts for, with the check its value must pass. */
  keys: Readonly<Record<string, Check>>
  /** The tool's other arguments, such as `blocks`, which leave a call in the generic form. */
  unworded: readonly string[]
}

/** Each tool Seti words, with every argument the tool defines. */
export const SLACK_CLIENT_TOOLS: Readonly<Record<string, ClientTool>> = {
  conversations_add_message: {
    kind: 'send',
    keys: {
      channel_id: isDestination,
      text: isString,
      content_type: (value) => CONTENT_TYPES.has(value),
      thread_ts: isTs,
    },
    unworded: ['blocks'],
  },
  reactions_add: { kind: 'react', keys: REACTION, unworded: [] },
  reactions_remove: { kind: 'unreact', keys: REACTION, unworded: [] },
}

/** The client tool a call names; undefined for any other, reads included. */
export function slackClientTool(tool: string): string | undefined {
  const [prefix, server, ...rest] = tool.split('__')
  const name = rest.join('__')
  return prefix === 'mcp' && server !== undefined && name in SLACK_CLIENT_TOOLS ? name : undefined
}

/** The client's tools by what they do; a message and a reaction both put something before people. */
export const SLACK_CLIENT_PATTERNS: MessagingTools = {
  send: Object.keys(SLACK_CLIENT_TOOLS),
  read: [
    'channels_list',
    'conversations_history',
    'conversations_search_messages',
    'conversations_unreads',
    'users_search',
    'usergroups_list',
    'usergroups_me',
  ],
  thread: ['conversations_replies'],
  manage: [],
}

/** Where a call goes as written: a Slack id, or a `#channel` or `@person` the server resolves. */
export type ClientTarget = { id: string } | { name: string; kind: 'channel' | 'user' }

/** The destination a client call names; null when it names none Seti reads. */
export function clientTarget(input: Record<string, unknown>): ClientTarget | null {
  const value = input.channel_id
  if (!isDestination(value) || typeof value !== 'string') {
    return null
  }
  if (SLACK_ID.test(value)) {
    return { id: value }
  }
  return { name: value.slice(1), kind: value.startsWith('#') ? 'channel' : 'user' }
}

/** What Seti knows when it words a client call. */
export interface SlackClientLookup {
  /** Names by id, for the destination and the ids its text mentions. */
  names: ReadonlyMap<string, string>
  /** The one id Seti's directory holds for a `#name` or `@name`; null for none or several. */
  resolved: string | null
  /** The day Seti last saw the destination's name, when that is long ago; null otherwise. */
  staleSince: string | null
}

interface Place {
  shown: string
  person: boolean
  /** The id behind a destination given by name, for its tooltip. */
  hint: string | undefined
  /** Why the destination needs a careful read; null when Seti knows it. */
  unknown: string | null
}

function placeOf(target: ClientTarget, look: SlackClientLookup): Place {
  if ('id' in target) {
    const person = /^[UW]/.test(target.id) || (target.id.startsWith('D') && look.names.has(target.id))
    const known = look.names.has(target.id)
    const shown = slackDisplay(target.id, look.names.get(target.id) ?? null)
    return { shown, person, hint: undefined, unknown: known ? null : '' }
  }
  const shown = oneLineName(`${target.kind === 'channel' ? '#' : '@'}${target.name}`)
  const person = target.kind === 'user'
  if (look.resolved === null) {
    return { shown, person, hint: undefined, unknown: `Seti does not know this ${person ? 'person' : 'channel'}` }
  }
  return { shown, person, hint: `${person ? 'Slack user' : 'Channel'} ${look.resolved}`, unknown: null }
}

function headline(kind: Kind, place: Place, input: Record<string, unknown>): string {
  const where = place.shown
  const emoji = typeof input.emoji === 'string' ? input.emoji : ''
  switch (kind) {
    case 'react':
      return `React :${emoji}: to a message in ${where}`
    case 'unreact':
      return `Remove your :${emoji}: reaction from a message in ${where}`
    case 'send':
      if (typeof input.thread_ts === 'string') {
        return `Reply in a thread ${place.person ? 'with' : 'in'} ${where}`
      }
      return place.person ? `Message ${where}` : `Send to ${where}`
  }
}

const REQUIRED: Readonly<Record<Kind, readonly string[]>> = {
  send: ['channel_id', 'text'],
  react: ['channel_id', 'timestamp', 'emoji'],
  unreact: ['channel_id', 'timestamp', 'emoji'],
}

/** Every argument is one the entry accounts for, of its type, and the needed ones are there. */
function accounted(kind: Kind, keys: Readonly<Record<string, Check>>, input: Record<string, unknown>): boolean {
  const known = Object.entries(input).every(([key, value]) => {
    const check = keys[key]
    return check !== undefined && (value === undefined || check(value))
  })
  const present = REQUIRED[kind].every((key) => {
    const value = input[key]
    return typeof value === 'string' && value.trim() !== ''
  })
  return known && present
}

const EDIT: MessageEdit = {
  field: 'text',
  max: MESSAGE_MAX,
  broadcasts: true,
  subject: null,
  html: null,
  simplifies: false,
}

const PLAIN_TEXT = 'Plain text'
const KEEP_HINT =
  'Sends it as plain text (content_type text/plain): Slack keeps every line break and shows ' +
  'Markdown marks such as **bold** as typed. The text itself does not change.'

/** The content type for the muted line, with how many line breaks Markdown joins. */
function kindOf(markdown: boolean, joined: number): string {
  if (!markdown) {
    return PLAIN_TEXT
  }
  if (joined === 0) {
    return 'Markdown'
  }
  return `Markdown: Slack joins ${String(joined)} line break${joined === 1 ? '' : 's'}`
}

/** The send as plain text, which keeps every line break, where Markdown would join some. */
function keptBreaks(shown: string, joined: number, notes: readonly string[]): KeepBreaks | undefined {
  const note = [...notes, PLAIN_TEXT].join('. ')
  return joined === 0 ? undefined : { args: { content_type: 'text/plain' }, message: shown, note, hint: KEEP_HINT }
}

/**
 * A message the client sends: the quoted text as Slack will show it for its content type, its
 * facts, whether a notification may send it, and how to keep line breaks Markdown would join.
 */
function sendOf(input: Record<string, unknown>, place: Place, look: SlackClientLookup) {
  const raw = typeof input.text === 'string' ? input.text : ''
  const readable = (text: string) => shownMessage(readableBroadcasts(readableSlack(text, look.names, false)))
  const message = readable(raw)
  const broadcast = notifiesEveryone(raw)
  const markdown = input.content_type !== 'text/plain'
  const posted = markdown ? slackMarkdown(raw) : { text: raw, joined: 0 }
  const notes = [
    place.unknown ?? '',
    broadcast ? `Notifies everyone in ${place.shown}` : '',
    look.staleSince === null ? '' : `Name last seen ${look.staleSince}`,
    message.hid ? 'Hidden characters removed here' : '',
  ].filter((note) => note !== '')
  const careful = place.unknown !== null || broadcast || look.staleSince !== null || message.hid
  return {
    notes,
    kind: kindOf(markdown, posted.joined),
    warn: broadcast || message.hid,
    quick: !careful,
    message: readable(posted.text).text,
    breaks: keptBreaks(message.text, posted.joined, notes),
  }
}

/**
 * A send or reaction of the user's own Slack MCP server in plain words; null for any other call,
 * or one with an argument Seti does not account for, which then shows in the generic form. A
 * destination given by name shows as given, since the server, not Seti, resolves it.
 */
export function plainSlackClient(
  tool: string,
  input: Record<string, unknown>,
  look: SlackClientLookup,
): RequestPlain | null {
  const name = slackClientTool(tool)
  const spec = name === undefined ? undefined : SLACK_CLIENT_TOOLS[name]
  const target = clientTarget(input)
  if (spec === undefined || target === null || !accounted(spec.kind, spec.keys, input)) {
    return null
  }
  const place = placeOf(target, look)
  const text = headline(spec.kind, place, input)
  const action = { text, title: null, quoted: false, ...(place.hint === undefined ? {} : { hint: place.hint }) }
  const bare = { email: null, others: 0, steps: null, accounted: true, actions: [action] }
  if (spec.kind !== 'send') {
    const notes = [place.unknown ?? '', look.staleSince === null ? '' : `Name last seen ${look.staleSince}`]
    const shown = notes.filter((note) => note !== '')
    const note = shown.length === 0 ? null : shown.join('. ')
    const quick = place.unknown === null && look.staleSince === null
    return { ...bare, note, warn: false, quick, message: null, sends: false, edit: null }
  }
  const { notes, kind, breaks, ...sent } = sendOf(input, place, look)
  const note = [...notes, kind].join('. ')
  return { ...bare, ...sent, note, sends: true, edit: EDIT, ...(breaks === undefined ? {} : { breaks }) }
}

/** One line of a client send for a summary: where it goes as written, then its text. */
export function slackClientSummary(tool: string, input: Record<string, unknown>): string | null {
  const name = slackClientTool(tool)
  const where = typeof input.channel_id === 'string' ? input.channel_id : ''
  if (name === undefined || where === '') {
    return null
  }
  const text = typeof input.text === 'string' ? input.text : ''
  return name === 'conversations_add_message' ? `Send to ${where}: ${text}` : `${name} in ${where}`
}
