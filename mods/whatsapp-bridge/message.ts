import { firstText, isRecord, textAt, type JsonRecord, type WebhookParsed } from '@seti/mod-api'

/** How much of a message reaches the channel; WhatsApp allows far longer ones. */
const TEXT_MAX = 2000
const NAME_MAX = 80
const MEDIA = new Set(['image', 'video', 'audio', 'document', 'sticker'])

const clip = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max - 3)}...`)

/** Why a delivery is not a message someone sent the user, or null when it is one. */
function ignored(payload: JsonRecord): string | null {
  const eventType = textAt(payload, 'eventType')
  if (eventType !== '') {
    return clip(`${eventType} event`, NAME_MAX)
  }
  if (textAt(payload, 'mediaType') === 'reaction') {
    return 'reaction event'
  }
  if (payload.isFromMe === true) {
    return 'own message'
  }
  const chat = textAt(payload, 'chatJID')
  if (chat === '') {
    return 'no chat'
  }
  return chat.endsWith('@broadcast') ? 'status or broadcast' : null
}

/** The text, with media as [image] and the like before its caption; never the media itself. */
function messageText(payload: JsonRecord): string {
  const content = textAt(payload, 'content')
  const media = textAt(payload, 'mediaType')
  if (media === '') {
    return content
  }
  const tag = MEDIA.has(media) ? `[${media}]` : '[attachment]'
  return content === '' ? tag : `${tag} ${content}`
}

/** One incoming message as one event, or the reason the delivery is left out. */
export function parseMessage(payload: unknown): WebhookParsed {
  const root = isRecord(payload) ? payload : {}
  const reason = ignored(root)
  if (reason !== null) {
    return { kind: 'ignore', reason }
  }
  const text = messageText(root)
  if (text === '') {
    return { kind: 'ignore', reason: 'no text' }
  }
  const chat = textAt(root, 'chatJID')
  const group = root.isGroup === true || chat.endsWith('@g.us')
  const who = clip(firstText(textAt(root, 'senderName'), textAt(root, 'sender'), chat), NAME_MAX)
  const where = group ? ` in ${clip(firstText(textAt(root, 'chatName'), 'a group'), NAME_MAX)}` : ''
  return {
    kind: 'event',
    fields: {
      source: 'WhatsApp',
      severity: 'info',
      kind: group ? 'message.group' : 'message.direct',
      title: `Message from ${who}${where}`,
      detail: clip(text, TEXT_MAX),
      url: null,
      occurred_at: new Date().toISOString(),
    },
  }
}
