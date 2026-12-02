import path from 'node:path'
import type { RequestPlain } from '@seti/shared'
import { oneLineName, shownMessage } from './plain-message.js'

/** A WhatsApp chat as a request names it, and whether Seti resolved it to a name; never yet. */
interface Chat {
  who: string
  known: boolean
}

const PHONE = /^(\d{6,15})(?:@s\.whatsapp\.net)?$/
const GROUP = /^\d{6,30}(?:-\d{1,20})?@g\.us$/

/** The chat a recipient field names; null for a value Seti cannot read as a chat. */
function chatOf(value: unknown): Chat | null {
  if (typeof value !== 'string') {
    return null
  }
  const phone = PHONE.exec(value)?.[1]
  if (phone !== undefined) {
    return { who: `+${phone}`, known: false }
  }
  return GROUP.test(value) ? { who: 'a group (name not known)', known: false } : null
}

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

const plainOf = (text: string, rest: Partial<RequestPlain>): RequestPlain => ({
  actions: [{ text, title: null, quoted: false }],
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
function readOf(title: string, input: Record<string, unknown>): RequestPlain {
  const query = textOf(input.query)
  const chat = chatOf(input.chat_jid)
  const notes = [
    chat === null ? '' : `In your chat with ${chat.who}`,
    query === null ? '' : `Matching "${oneLineName(query, 60)}"`,
  ]
  const note = notes.filter((part) => part !== '').join('. ')
  return plainOf(title, { note: note === '' ? null : note, quick: true })
}

const fileName = (value: unknown) => {
  const given = textOf(value)
  return given === null ? null : oneLineName(path.basename(given), 60)
}

/** A send's headline, or null when an argument it needs is missing or not what Seti reads. */
function sendTitle(name: string, input: Record<string, unknown>, chat: Chat): string | null {
  switch (name) {
    case 'send_message':
      if (textOf(input.message) === null) {
        return null
      }
      return textOf(input.quoted_message_id) === null
        ? `Message ${chat.who} on WhatsApp`
        : `Reply to ${chat.who} on WhatsApp`
    case 'send_file': {
      const file = fileName(input.media_path)
      return file === null ? null : `Send "${file}" to ${chat.who} on WhatsApp`
    }
    case 'send_audio_message':
      return fileName(input.media_path) === null ? null : `Send a voice message to ${chat.who} on WhatsApp`
    default: {
      const emoji = typeof input.emoji === 'string' ? oneLineName(input.emoji, 12) : null
      if (emoji === null || emoji.length > 8) {
        return null
      }
      return emoji === ''
        ? `Remove a reaction in your chat with ${chat.who}`
        : `React ${emoji} in your chat with ${chat.who}`
    }
  }
}

/** The facts a send states, and whether any of them asks for a careful read. */
function sendFacts(name: string, input: Record<string, unknown>, hid: boolean) {
  const mentions = Array.isArray(input.mentions) ? input.mentions.length : 0
  const people = mentions === 1 ? 'person' : 'people'
  const notes = [
    mentions > 0 ? `Mentions ${String(mentions)} ${people}` : '',
    hid ? 'Hidden characters removed here' : '',
  ]
  const attaches = name === 'send_file' || name === 'send_audio_message'
  const shown = notes.filter((note) => note !== '')
  return { note: shown.length === 0 ? null : shown.join('. '), careful: attaches || mentions > 0 || hid }
}

/** A send to a WhatsApp chat in plain words; null when any argument is unknown or unreadable. */
function sendOf(name: string, keys: readonly string[], input: Record<string, unknown>): RequestPlain | null {
  const chat = chatOf(input.recipient)
  const known = Object.entries(input).every(([key, value]) => keys.includes(key) && typed(key, value))
  const title = chat === null || !known ? null : sendTitle(name, input, chat)
  if (chat === null || title === null) {
    return null
  }
  const body = textOf(input.message) ?? textOf(input.caption)
  const message = body === null ? null : shownMessage(body)
  const hid = message?.hid === true
  const facts = sendFacts(name, input, hid)
  return plainOf(title, {
    note: facts.note,
    warn: hid,
    quick: chat.known && !facts.careful,
    message: message?.text ?? null,
    sends: true,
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
 * Seti accounts for; null for any other call, which shows as written.
 */
export function plainWhatsapp(tool: string, input: Record<string, unknown>): RequestPlain | null {
  const name = whatsappTool(tool)
  if (name === undefined) {
    return null
  }
  const read = READS[name]
  if (read !== undefined) {
    return readOf(read, input)
  }
  const keys = SENDS[name]
  return keys === undefined ? null : sendOf(name, keys, input)
}
