import type { RequestPlain } from '@seti/shared'
import { oneLineName, shownMessage } from './plain-message.js'
import { chatOf, type Chat, type WhatsappLookup } from './plain-whatsapp-chat.js'
import { sendTitle } from './plain-whatsapp-words.js'

const textOf = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value : null)

const READS: Readonly<Record<string, string>> = {
  list_chats: 'Read your WhatsApp chat list',
  list_messages: 'Read your WhatsApp messages',
  search_contacts: 'Search your WhatsApp contacts',
  get_chat: 'Read a WhatsApp chat',
  get_direct_chat_by_contact: 'Read a WhatsApp chat',
  get_contact_chats: 'Read a WhatsApp contact',
  get_contact: 'Read a WhatsApp contact',
  get_last_interaction: 'Read a WhatsApp contact',
  get_message_context: 'Read WhatsApp messages',
  download_media: 'Open a WhatsApp media file',
  view_media: 'Open a WhatsApp media file',
  transcribe_audio: 'Open a WhatsApp media file',
}

const SENDS: Readonly<Record<string, readonly string[]>> = {
  send_message: ['recipient', 'message', 'quoted_message_id', 'quoted_sender_jid', 'quoted_content', 'mentions'],
  send_file: ['recipient', 'media_path', 'caption'],
  send_audio_message: ['recipient', 'media_path'],
  send_reaction: ['recipient', 'message_id', 'emoji', 'from_me', 'sender_jid'],
}

/** The longest text WhatsApp takes: a message, or a file's caption. */
const MESSAGE_MAX = 65_536
const CAPTION_MAX = 1024

/** A message edit with no subject and no HTML beside it. */
const ONLY_TEXT = { subject: null, html: null, simplifies: false }

/** The argument holding the text a send carries, which the user may edit in place. */
function editOf(input: Record<string, unknown>) {
  if (textOf(input.message) !== null) {
    return { field: 'message', max: MESSAGE_MAX, broadcasts: false, ...ONLY_TEXT }
  }
  return textOf(input.caption) === null ? null : { field: 'caption', max: CAPTION_MAX, broadcasts: false, ...ONLY_TEXT }
}

/** Whether an argument has the type the tool takes; a wrong type shows the call as written. */
function typed(key: string, value: unknown): boolean {
  if (key === 'mentions') {
    return value === null || (Array.isArray(value) && value.every((one) => typeof one === 'string'))
  }
  return key === 'from_me' ? typeof value === 'boolean' : typeof value === 'string'
}

/** The tool a call names on its server; its server's identity is checked apart. */
function whatsappTool(tool: string): string | undefined {
  const [prefix, server, ...rest] = tool.split('__')
  return prefix === 'mcp' && server !== undefined ? rest.join('__') : undefined
}

const plainOf = (text: string, detail: string | null, rest: Partial<RequestPlain>): RequestPlain => ({
  actions: [{ text, title: null, quoted: false, ...(detail === null ? {} : { detail }) }],
  note: null,
  warn: false,
  quick: false,
  message: null,
  sends: false,
  edit: null,
  email: null,
  others: 0,
  steps: null,
  accounted: true,
  ...rest,
})

/** A read of the user's own WhatsApp: what it reads, and the search it narrows to. */
function readOf(title: string, input: Record<string, unknown>, look: WhatsappLookup): RequestPlain {
  const query = textOf(input.query)
  const chat = chatOf(input.chat_jid, look)
  const notes = [
    chat === null ? '' : `In your chat with ${chat.who}`,
    query === null ? '' : `Matching "${oneLineName(query, 60)}"`,
  ]
  const note = notes.filter((part) => part !== '').join('. ')
  return plainOf(title, null, { note: note === '' ? null : note, quick: true })
}

/** A mention that reaches every member of a group. */
const EVERYONE = /(?:^|\s)@(?:all|everyone)\b/i

/** What a send's text and arguments reach beyond the chat's reader: mentions, and everyone. */
function reachOf(input: Record<string, unknown>, chat: Chat) {
  const mentions = Array.isArray(input.mentions) ? input.mentions.length : 0
  const everyone = chat.group && EVERYONE.test(textOf(input.message) ?? '')
  const people = mentions === 1 ? 'person' : 'people'
  const notes = [
    everyone ? `Mentions everyone in ${chat.who}` : '',
    mentions > 0 ? `Mentions ${String(mentions)} ${people}` : '',
  ]
  return { notes, everyone, wide: everyone || mentions > 0 }
}

/** The facts a send states, and whether any of them asks for a careful read. */
function sendFacts(name: string, input: Record<string, unknown>, chat: Chat, hid: boolean) {
  const reach = reachOf(input, chat)
  const first = chat.named && !chat.chatted && name !== 'send_reaction'
  const where = chat.group ? 'group' : 'number'
  const notes = [
    ...chat.notes,
    first ? `First message to this ${where}` : '',
    ...reach.notes,
    hid ? 'Hidden characters removed here' : '',
  ].filter((note) => note !== '')
  const attaches = name === 'send_file' || name === 'send_audio_message'
  return {
    note: notes.length === 0 ? null : notes.join('. '),
    warn: chat.warn || reach.everyone || hid,
    careful: !chat.known || first || attaches || reach.wide || hid,
  }
}

/** A send to a WhatsApp chat in plain words; null when any argument is unknown or unreadable. */
function sendOf(
  name: string,
  keys: readonly string[],
  input: Record<string, unknown>,
  look: WhatsappLookup,
): RequestPlain | null {
  const chat = chatOf(input.recipient, look)
  const known = Object.entries(input).every(([key, value]) => keys.includes(key) && typed(key, value))
  const title = chat === null || !known ? null : sendTitle(name, input, chat, look)
  if (chat === null || title === null) {
    return null
  }
  const body = textOf(input.message) ?? textOf(input.caption)
  const message = body === null ? null : shownMessage(body)
  const facts = sendFacts(name, input, chat, message?.hid === true)
  return plainOf(title, chat.detail, {
    note: facts.note,
    warn: facts.warn,
    quick: !facts.careful,
    message: message?.text ?? null,
    sends: name !== 'send_reaction',
    edit: editOf(input),
  })
}

/** Whether the WhatsApp entries know this tool, so its words come from them or it shows raw. */
export function whatsappKnows(tool: string): boolean {
  const name = whatsappTool(tool)
  return name !== undefined && (name in READS || name in SENDS)
}

/** Whether the WhatsApp entries know this tool as a send. */
export function whatsappSends(tool: string): boolean {
  const name = whatsappTool(tool)
  return name !== undefined && name in SENDS
}

/**
 * A WhatsApp call in plain words: a read of the user's own chats, or a send whose every argument
 * Seti accounts for, naming each chat by what Seti learned of it; null for any other call, which
 * shows as written.
 */
export function plainWhatsapp(
  tool: string,
  input: Record<string, unknown>,
  look: WhatsappLookup = new Map(),
): RequestPlain | null {
  const name = whatsappTool(tool)
  if (name === undefined) {
    return null
  }
  const read = READS[name]
  if (read !== undefined) {
    return readOf(read, input, look)
  }
  const keys = SENDS[name]
  return keys === undefined ? null : sendOf(name, keys, input, look)
}
