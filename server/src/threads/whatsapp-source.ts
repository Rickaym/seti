import { inQuotes, isRecord } from '@seti/shared'
import { whatsappNames } from '../store/whatsapp-names.js'
import { whatsappJid } from '../whatsapp/jid.js'
import type { InboundMessage, ThreadSource } from './sources.js'
import { plainTitle } from './titles.js'

const MESSAGE_ID = /^[A-Za-z0-9]{6,64}$/

/** The chat id a value names, as the bridge's chatJID spells it; null for anything else. */
const chatOf = (value: unknown): string | null => whatsappJid(value)?.jid ?? null

const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null)

/** A message the WhatsApp bridge posted, by the fields its webhook always sends. */
const bridgeMessage = (payload: unknown) =>
  isRecord(payload) &&
  typeof payload.isFromMe === 'boolean' &&
  typeof payload.sender === 'string' &&
  typeof payload.content === 'string' &&
  chatOf(payload.chatJID) !== null
    ? payload
    : null

/** Whose message a bridge message quotes: the user's account's, someone else's, or none known. */
function quoteOf(msg: Record<string, unknown>): InboundMessage['quotes'] {
  if (msg.quotedIsFromMe === true) {
    return 'own'
  }
  return msg.quotedIsFromMe === false ? 'other' : null
}

/** A new message someone else wrote; null for the user's own, reactions and anything else. */
function readBridge(payload: unknown): InboundMessage | null {
  const msg = bridgeMessage(payload)
  const chat = msg === null ? null : chatOf(msg.chatJID)
  const id = msg === null ? null : text(msg.messageId)
  if (msg === null || chat === null || id === null || !MESSAGE_ID.test(id)) {
    return null
  }
  if (msg.isFromMe === true || text(msg.eventType) !== null || text(msg.sender) === null) {
    return null
  }
  return {
    service: 'whatsapp',
    container: chat,
    thread: null,
    message: id,
    author: String(msg.sender),
    author_name: text(msg.senderName),
    bot: false,
    text: String(msg.content),
    direct: whatsappJid(chat)?.group === false,
    quotes: quoteOf(msg),
  }
}

/** A chat as an update names it: by the name Seti learned for it, else its number or as a group. */
async function chatPlace(chat: string): Promise<string> {
  const id = whatsappJid(chat)
  const known = id === null ? null : ((await whatsappNames.of([id.jid])).get(id.jid)?.name ?? null)
  const name = known === null ? null : plainTitle(known)
  if (id === null || id.group) {
    return name === null ? 'a WhatsApp group' : `the WhatsApp group ${inQuotes(name)}`
  }
  if (name !== null) {
    const number = id.phone ?? `ID ending ${id.tail}`
    return `the WhatsApp chat with ${inQuotes(name)} (${number})`
  }
  return id.phone === null ? `a WhatsApp chat with ID ending ${id.tail}` : `WhatsApp ${id.phone}`
}

/** Messages the local WhatsApp bridge posts to a webhook, read for chats agents wrote in. */
export const WHATSAPP: ThreadSource = {
  service: 'whatsapp',
  label: 'WhatsApp',
  ordered: false,
  mentionsOnlyUnfiltered: false,
  isMessage: (payload) => bridgeMessage(payload) !== null,
  read: readBridge,
  profileName: () => null,
  place: chatPlace,
  author: async (id, given) => Promise.resolve(given ?? (/^\d+$/.test(id) ? `+${id}` : id)),
  readable: async (body) => Promise.resolve(body),
  mentionsOwner: () => false,
  link: () => null,
}
