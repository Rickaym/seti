import { isRecord, type SentPlace } from '@seti/shared'
import { whatsappSendFields } from '../whatsapp/fields.js'
import { whatsappJid } from '../whatsapp/jid.js'

/** The WhatsApp tools that put a message in a chat; a reaction is no message to answer. */
const MESSAGE_SENDS = new Set(['send_message', 'send_file', 'send_audio_message'])

function succeeded(result: string): boolean {
  try {
    const parsed: unknown = JSON.parse(result.trim())
    return isRecord(parsed) && parsed.success === true
  } catch {
    return false
  }
}

/** A person's id as the bridge names a message's sender: the JID's user part. */
function personOf(value: unknown): string[] {
  const id = whatsappJid(value)
  return id === null || id.group ? [] : [id.jid.slice(0, id.jid.indexOf('@'))]
}

/** The people a send answers or mentions: the author of the message it quotes and each mention. */
function addresseesOf(input: Record<string, unknown>): string[] {
  const mentions: unknown[] = Array.isArray(input.mentions) ? input.mentions : []
  return [...new Set([input.quoted_sender_jid, ...mentions].flatMap(personOf))]
}

/** The chat a successful send wrote in; with no message id answered, the chat is the thread. */
export function whatsappSentIn(tool: string, input: Record<string, unknown>, result: string): SentPlace | null {
  const chat = whatsappJid(whatsappSendFields(input).recipient)?.jid ?? null
  if (!MESSAGE_SENDS.has(tool) || chat === null || !succeeded(result)) {
    return null
  }
  return { container: chat, thread: chat, message: null, url: null, addressees: addresseesOf(input) }
}
