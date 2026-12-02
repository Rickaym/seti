import { isRecord } from '@seti/shared'
import type { InboundMessage, ThreadSource } from './sources.js'

const PERSON = /^(\d{6,15})@(?:s\.whatsapp\.net|lid)$/
const GROUP = /^\d{6,30}(?:-\d{1,20})?@g\.us$/
const PHONE = /^\+?(\d{6,15})$/
const MESSAGE_ID = /^[A-Za-z0-9]{6,64}$/

/** The chat a WhatsApp recipient names, as the bridge's chatJID spells it; null for anything else. */
export function whatsappChat(recipient: unknown): string | null {
  if (typeof recipient !== 'string') {
    return null
  }
  const value = recipient.trim()
  const phone = PHONE.exec(value)?.[1]
  if (phone !== undefined) {
    return `${phone}@s.whatsapp.net`
  }
  return PERSON.test(value) || GROUP.test(value) ? value : null
}

const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null)

/** A message the WhatsApp bridge posted, by the fields its webhook always sends. */
const bridgeMessage = (payload: unknown) =>
  isRecord(payload) &&
  typeof payload.isFromMe === 'boolean' &&
  typeof payload.sender === 'string' &&
  typeof payload.content === 'string' &&
  whatsappChat(payload.chatJID) !== null
    ? payload
    : null

/** A new message someone else wrote; null for the user's own, reactions and anything else. */
function readBridge(payload: unknown): InboundMessage | null {
  const msg = bridgeMessage(payload)
  const chat = msg === null ? null : whatsappChat(msg.chatJID)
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
    direct: !GROUP.test(chat),
    quotes_own: msg.quotedIsFromMe === true,
  }
}

/** A chat as an update names it: the person's number, or a group without its name. */
function chatPlace(chat: string): string {
  const person = PERSON.exec(chat)?.[1]
  return person === undefined ? 'a WhatsApp group' : `WhatsApp +${person}`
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
  place: async (chat) => Promise.resolve(chatPlace(chat)),
  author: async (id, given) => Promise.resolve(given ?? (/^\d+$/.test(id) ? `+${id}` : id)),
  readable: async (body) => Promise.resolve(body),
  mentionsOwner: () => false,
  link: () => null,
}
