import { isRecord, type RuntimeEvent, type ToolCall } from '@seti/shared'
import { now } from '../db.js'
import { messagingService, type MessagingService } from '../mcp-identity.js'
import type { WhatsappSighting } from '../store/whatsapp-names.js'
import { rememberWhatsappChats } from './directory.js'
import { whatsappJid } from './jid.js'
import { chatName } from './names.js'

/** The WhatsApp server's tools whose answers state chats by JID with their names. */
const LISTINGS = new Set(['list_chats', 'search_contacts', 'get_chat'])

/** The most chats Seti reads from one answer. */
const ANSWER_MAX = 500

const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** An answer's JSON: one value, or several one after another as the server's text blocks join. */
function answerValues(text: string): unknown[] {
  const whole = parsed(text)
  const values = whole === undefined ? text.split(/\n(?=\{)/).map(parsed) : [whole]
  return values.flatMap((value): unknown[] => {
    const inner: unknown = isRecord(value) && Array.isArray(value.result) ? value.result : value
    return Array.isArray(inner) ? (inner as unknown[]) : [inner]
  })
}

/** A chat an answer lists: its JID with its name, and for a chat listing whether it has messages. */
function listed(tool: string, entry: unknown): WhatsappSighting[] {
  const id = isRecord(entry) ? whatsappJid(entry.jid) : null
  if (!isRecord(entry) || id === null || id.jid !== entry.jid) {
    return []
  }
  const name = chatName(entry.name, id.jid)
  const chatted = tool !== 'search_contacts' && typeof entry.last_message_time === 'string'
  return name === null && !chatted ? [] : [{ jid: id.jid, group: id.group, name, chatted }]
}

/** The chats the answer to a listing call states. */
export function chatsInAnswer(tool: string, text: string): WhatsappSighting[] {
  return answerValues(text)
    .slice(0, ANSWER_MAX)
    .flatMap((entry) => listed(tool, entry))
}

/** A listing call that ended well, with the server it went to. */
interface Listing {
  server: string
  tool: string
}

function listingOf(call: ToolCall): Listing | null {
  const tool = call.mcp?.tool.split('__').at(-1)
  return call.mcp === undefined || tool === undefined || !LISTINGS.has(tool) ? null : { server: call.mcp.server, tool }
}

/** Tracks listing calls per task and yields each answer that ended well, with its text. */
function createListingWatcher() {
  const pending = new Map<string, Map<string, Listing>>()
  return (taskId: string, events: readonly RuntimeEvent[]): (Listing & { text: string })[] => {
    const calls = pending.get(taskId) ?? new Map<string, Listing>()
    pending.set(taskId, calls)
    const answers = events.flatMap((event) => {
      if (event.type === 'tool.started') {
        const listing = listingOf(event.call)
        if (listing !== null) {
          calls.set(event.call.callId, listing)
        }
        return []
      }
      const listing = event.type === 'tool.ended' ? calls.get(event.callId) : undefined
      if (event.type !== 'tool.ended' || listing === undefined) {
        return []
      }
      calls.delete(event.callId)
      return event.status === 'ok' ? [{ ...listing, text: event.result.text }] : []
    })
    if (calls.size === 0) {
      pending.delete(taskId)
    }
    return answers
  }
}

const watchListings = createListingWatcher()

/**
 * Learns chat names from the answers the WhatsApp server, proved by where it runs (PERM-20),
 * gives an agent's listing calls; never from a message's text, which anyone writes.
 */
export async function learnWhatsappChats(
  taskId: string,
  events: readonly RuntimeEvent[],
  identify: (server: string) => Promise<MessagingService | null> = messagingService,
): Promise<void> {
  for (const answer of watchListings(taskId, events)) {
    const chats = chatsInAnswer(answer.tool, answer.text)
    if (chats.length > 0 && (await identify(answer.server)) === 'whatsapp') {
      await rememberWhatsappChats(chats, 'agent tool result', now())
    }
  }
}

const text = (value: unknown) => (typeof value === 'string' ? value : null)

/** A message the WhatsApp bridge posted, by the fields its webhook always sends; null otherwise. */
function bridgeMessage(payload: unknown) {
  const chat = isRecord(payload) ? whatsappJid(payload.chatJID) : null
  return isRecord(payload) && chat !== null && typeof payload.isFromMe === 'boolean' && text(payload.sender) !== null
    ? { payload, chat }
    : null
}

/**
 * The chat a bridge delivery names: a message passed in it, under the name the bridge gave the
 * chat, else, in a direct chat, the name its sender goes by.
 */
export function chatInDelivery(payload: unknown): WhatsappSighting | null {
  const message = bridgeMessage(payload)
  if (message === null) {
    return null
  }
  const { chat } = message
  const own = message.payload.isFromMe === true
  const direct = !chat.group && !own && chat.jid.split('@')[0] === message.payload.sender
  const sender = direct ? chatName(message.payload.senderName, chat.jid) : null
  const name = chatName(message.payload.chatName, chat.jid) ?? sender
  return { jid: chat.jid, group: chat.group, name, chatted: true }
}

/** Learns the chat a webhook delivery from the WhatsApp bridge names. */
export async function learnWhatsappDelivery(payload: unknown, at: string): Promise<void> {
  const chat = chatInDelivery(payload)
  if (chat !== null) {
    await rememberWhatsappChats([chat], 'whatsapp delivery', at)
  }
}
