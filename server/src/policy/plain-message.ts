import { slackSendKind, type SlackSendKind } from '@seti/shared'

/** A message send read from the one call's own arguments, before Seti names where it goes. */
export interface MessageSend {
  app: 'slack' | 'whatsapp'
  kind: SlackSendKind
  /** A Slack channel, DM or person id, or a WhatsApp number or JID. */
  target: string
  text: string
  /** Whether it replies in a thread, or to one WhatsApp message. */
  thread: boolean
  /** Whether a thread reply is also posted to the channel. */
  broadcast: boolean
  /** When a scheduled message posts, in Unix seconds; null for any other. */
  postAt: number | null
  files: string[]
  /** People a WhatsApp message mentions by number. */
  mentions: string[]
}

/** The arguments each Slack send takes; any other argument leaves the call as written. */
const SLACK_KEYS: Record<SlackSendKind, ReadonlySet<string>> = {
  send: new Set(['channel_id', 'message', 'thread_ts', 'reply_broadcast', 'draft_id', 'unfurl_app_links']),
  schedule: new Set(['channel_id', 'message', 'post_at', 'thread_ts', 'reply_broadcast', 'file_ids']),
  draft: new Set(['channel_id', 'message', 'thread_ts', 'file_ids']),
}
const WHATSAPP_KEYS: ReadonlySet<string> = new Set([
  'recipient',
  'message',
  'quoted_message_id',
  'quoted_sender_jid',
  'quoted_content',
  'mentions',
])

const SLACK_ID = /^[CGDUW][A-Z0-9]{8,11}$/
const THREAD_TS = /^\d{9,11}\.\d{1,6}$/
const WHATSAPP_TO = /^(\d{6,15}|\d{6,20}(-\d{1,12})?@(s\.whatsapp\.net|g\.us))$/
const MENTION = /^\d{6,15}(@s\.whatsapp\.net)?$/

/** A value of a call's argument read as its expected type; `bad` when it holds another type. */
const bad = Symbol('bad')
type Read<T> = T | undefined | typeof bad

function textArg(input: Record<string, unknown>, key: string): Read<string> {
  const value = input[key]
  if (value === undefined || value === null) {
    return undefined
  }
  return typeof value === 'string' ? value : bad
}

function flagArg(input: Record<string, unknown>, key: string): Read<boolean> {
  const value = input[key]
  return value === undefined || typeof value === 'boolean' ? value : bad
}

function listArg(input: Record<string, unknown>, key: string, form: RegExp): Read<string[]> {
  const value = input[key]
  if (value === undefined || value === null) {
    return undefined
  }
  const all = Array.isArray(value) ? value : []
  const good = all.filter((item): item is string => typeof item === 'string' && form.test(item))
  return Array.isArray(value) && good.length === all.length ? good : bad
}

const onlyKeys = (input: Record<string, unknown>, keys: ReadonlySet<string>) =>
  Object.keys(input).every((key) => keys.has(key))

/** The address, text and thread of a Slack send, each of the form Slack takes; null otherwise. */
function slackCore(input: Record<string, unknown>): { target: string; message: string; thread: boolean } | null {
  const target = textArg(input, 'channel_id')
  const message = textArg(input, 'message')
  const thread = textArg(input, 'thread_ts')
  if (typeof target !== 'string' || !SLACK_ID.test(target) || typeof message !== 'string' || message.trim() === '') {
    return null
  }
  if (thread === bad || (thread !== undefined && !THREAD_TS.test(thread))) {
    return null
  }
  return { target, message, thread: thread !== undefined }
}

function slackSend(kind: SlackSendKind, input: Record<string, unknown>): MessageSend | null {
  const core = slackCore(input)
  const broadcast = flagArg(input, 'reply_broadcast')
  const files = listArg(input, 'file_ids', /^F[A-Z0-9]{8,}$/)
  const postAt = input.post_at
  const timed = kind !== 'schedule' || (typeof postAt === 'number' && Number.isInteger(postAt) && postAt > 0)
  const read = [broadcast, files, textArg(input, 'draft_id'), flagArg(input, 'unfurl_app_links')]
  if (core === null || !onlyKeys(input, SLACK_KEYS[kind]) || read.includes(bad) || !timed) {
    return null
  }
  return {
    app: 'slack',
    kind,
    target: core.target,
    text: core.message,
    thread: core.thread,
    broadcast: broadcast === true,
    postAt: typeof postAt === 'number' ? postAt : null,
    files: files === undefined || files === bad ? [] : files,
    mentions: [],
  }
}

function whatsappSend(input: Record<string, unknown>): MessageSend | null {
  const target = textArg(input, 'recipient')
  const message = textArg(input, 'message')
  const quoted = textArg(input, 'quoted_message_id')
  const mentions = listArg(input, 'mentions', MENTION)
  const read = [
    target,
    message,
    quoted,
    mentions,
    textArg(input, 'quoted_sender_jid'),
    textArg(input, 'quoted_content'),
  ]
  if (
    !onlyKeys(input, WHATSAPP_KEYS) ||
    read.includes(bad) ||
    typeof target !== 'string' ||
    !WHATSAPP_TO.test(target)
  ) {
    return null
  }
  if (typeof message !== 'string' || message.trim() === '') {
    return null
  }
  return {
    app: 'whatsapp',
    kind: 'send',
    target,
    text: message,
    thread: typeof quoted === 'string' && quoted !== '',
    broadcast: false,
    postAt: null,
    files: [],
    mentions: mentions === undefined || mentions === bad ? [] : mentions,
  }
}

const isWhatsappSend = (tool: string) => /whatsapp/i.test(tool) && tool.split('__').at(-1) === 'send_message'

/**
 * A message send read only from the one call's own arguments: a Slack send, draft or schedule, or
 * a WhatsApp send. Any argument Seti does not read, or one of another type or form, leaves it
 * null, so the request shows the call as written.
 */
export function messageSend(tool: string, input: Record<string, unknown>): MessageSend | null {
  const kind = slackSendKind(tool)
  if (kind !== null) {
    return slackSend(kind, input)
  }
  return isWhatsappSend(tool) ? whatsappSend(input) : null
}

const HIDDEN = /[\p{Cf}\p{Zl}\p{Zp}]|(?![\n\t])\p{Cc}/gu
const SLACK_LINK = /<((?:https?|mailto):[^|>\s]+)(?:\|([^>]*))?>/g

/** A link as its label and the address it really opens, never a label alone. */
const linkText = (label: string | undefined, url: string) =>
  label === undefined || label === '' || label === url ? url : `${label} (${url})`

/** Each markdown link `[label](url)` as its label and real address, read without backtracking. */
function markdownLinks(text: string): string {
  let out = ''
  let at = 0
  for (;;) {
    const open = text.indexOf('](', at)
    const start = open < 0 ? -1 : text.lastIndexOf('[', open)
    const end = open < 0 ? -1 : text.indexOf(')', open + 2)
    if (open < 0 || end < 0) {
      return out + text.slice(at)
    }
    const label = text.slice(start + 1, open)
    const url = text.slice(open + 2, end)
    const whole = start >= at && !/[\]\n]/.test(label) && /^\S+$/.test(url)
    out += whole ? `${text.slice(at, start)}${linkText(label, url)}` : text.slice(at, open + 2)
    at = whole ? end + 1 : open + 2
  }
}

/**
 * Message text as people will read what is sent: each link with its real address, and each
 * invisible or direction-changing character shown as its code point.
 */
export function shownMessage(text: string): string {
  return markdownLinks(text)
    .replace(SLACK_LINK, (_whole, url: string, label: string | undefined) => linkText(label, url))
    .replace(HIDDEN, (char) => `<U+${(char.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}>`)
}

/** A name for a title line, without characters that hide or reorder text. */
export const titleName = (name: string) => name.replace(HIDDEN, '').trim()

const EVERYONE = /<!(here|channel|everyone)(?:\|[^>]*)?>|(?:^|[^\w@])@(here|channel|everyone)\b/

/** The whole-channel mention a message makes, as `@here`; null with none. */
export function everyoneMention(text: string): string | null {
  const found = EVERYONE.exec(text)
  return found === null ? null : `@${found[1] ?? found[2] ?? ''}`
}
