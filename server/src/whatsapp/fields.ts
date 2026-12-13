import type { SendFields } from '@seti/shared'
import { oneLineName } from '../policy/plain-message.js'
import { whatsappJid } from './jid.js'

const textOf = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value : null)

/** The chat a WhatsApp send goes to, the message it quotes, and its text: a message or a caption. */
export function whatsappSendFields(input: Record<string, unknown>): SendFields {
  const field = ['message', 'caption'].find((key) => textOf(input[key]) !== null)
  const text = field === undefined ? null : textOf(input[field])
  const body = field === undefined || text === null ? null : { field, text }
  return {
    recipient: typeof input.recipient === 'string' ? input.recipient : null,
    thread: textOf(input.quoted_message_id),
    body,
  }
}

/** A chat or person by the name Seti learned, else the number, else that the name is not known. */
export function whatsappDisplay(id: string, name: string | null): string {
  if (name !== null) {
    return oneLineName(name, 60)
  }
  const jid = whatsappJid(id)
  if (jid === null) {
    return 'a chat (name not known)'
  }
  return jid.phone ?? (jid.group ? 'a group (name not known)' : 'a contact (name not known)')
}
