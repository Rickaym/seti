/** A WhatsApp chat as Seti keys it: its full JID, and the number it reaches when it has one. */
export interface WhatsappJid {
  jid: string
  group: boolean
  /** The phone number with its plus; null for a group or a linked id, which hides the number. */
  phone: string | null
  /** The last four digits of the id, to tell two chats of one name apart. */
  tail: string
}

const PHONE = /^(\d{6,15})(?:@s\.whatsapp\.net)?$/
const LINKED = /^(\d{6,20})@lid$/
const GROUP = /^(\d{6,30}(?:-\d{1,20})?)@g\.us$/

const tailOf = (digits: string) => digits.replace(/\D/g, '').slice(-4)

/** The chat a recipient or JID names: a number, a linked id or a group; null for anything else. */
export function whatsappJid(value: unknown): WhatsappJid | null {
  if (typeof value !== 'string') {
    return null
  }
  const phone = PHONE.exec(value)?.[1]
  if (phone !== undefined) {
    return { jid: `${phone}@s.whatsapp.net`, group: false, phone: `+${phone}`, tail: tailOf(phone) }
  }
  const linked = LINKED.exec(value)?.[1]
  if (linked !== undefined) {
    return { jid: value, group: false, phone: null, tail: tailOf(linked) }
  }
  const group = GROUP.exec(value)?.[1]
  return group === undefined ? null : { jid: value, group: true, phone: null, tail: tailOf(group) }
}

/** The fields of a WhatsApp call that name a chat or a person. */
const NAMED_FIELDS = ['recipient', 'chat_jid', 'quoted_sender_jid', 'sender_jid'] as const

/** The chats and people a WhatsApp call names, by JID. */
export function sendJids(input: Record<string, unknown>): string[] {
  return NAMED_FIELDS.flatMap((field) => {
    const id = whatsappJid(input[field])
    return id === null ? [] : [id.jid]
  })
}
