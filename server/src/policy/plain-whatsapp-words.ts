import path from 'node:path'
import { oneLineName } from './plain-message.js'
import { chatOf, type Chat, type WhatsappLookup } from './plain-whatsapp-chat.js'

const textOf = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value : null)

const fileName = (value: unknown) => {
  const given = textOf(value)
  return given === null ? null : oneLineName(path.basename(given), 60)
}

/** The person a reply or reaction answers, when Seti knows their name and nothing flags it. */
function personOf(value: unknown, look: WhatsappLookup): string | null {
  const person = chatOf(value, look)
  return person?.named === true && !person.warn ? person.who : null
}

/** A message or a reply: to a person, in a group, or to someone in a group. */
function messageTitle(input: Record<string, unknown>, chat: Chat, look: WhatsappLookup): string {
  if (textOf(input.quoted_message_id) === null) {
    return chat.group && chat.named ? `Send to ${chat.who} on WhatsApp` : `Message ${chat.who} on WhatsApp`
  }
  if (!chat.group || !chat.named) {
    return `Reply to ${chat.who} on WhatsApp`
  }
  const author = personOf(input.quoted_sender_jid, look)
  return author === null ? `Reply in ${chat.who} on WhatsApp` : `Reply to ${author} in ${chat.who}`
}

/** Whose message a reaction answers: the user's own, the person's, or someone's in a group. */
function reactionTitle(emoji: string, input: Record<string, unknown>, chat: Chat, look: WhatsappLookup) {
  if (!chat.named) {
    return `React ${emoji} in your chat with ${chat.who}`
  }
  const where = chat.group ? ` in ${chat.who}` : ''
  if (input.from_me === true) {
    return `React ${emoji} to your message${where}`
  }
  const author = chat.group ? personOf(input.sender_jid, look) : chat.who
  return author === null ? `React ${emoji} to a message${where}` : `React ${emoji} to ${author}'s message${where}`
}

/** A send's headline, or null when an argument it needs is missing or not what Seti reads. */
export function sendTitle(
  name: string,
  input: Record<string, unknown>,
  chat: Chat,
  look: WhatsappLookup,
): string | null {
  switch (name) {
    case 'send_message':
      return textOf(input.message) === null ? null : messageTitle(input, chat, look)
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
      return emoji === '' ? `Remove a reaction in your chat with ${chat.who}` : reactionTitle(emoji, input, chat, look)
    }
  }
}
