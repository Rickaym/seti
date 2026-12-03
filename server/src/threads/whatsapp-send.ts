import { isRecord, type ToolCall } from '@seti/shared'
import { whatsappJid } from '../whatsapp/jid.js'
import type { McpSend, McpSendReader } from './mcp-sends.js'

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
function sentIn(call: ToolCall, result: string): McpSend | null {
  const input = isRecord(call.input) ? call.input : {}
  const chat = whatsappJid(input.recipient)?.jid ?? null
  if (call.mcp === undefined || chat === null || !succeeded(result)) {
    return null
  }
  const addressees = addresseesOf(input)
  const sent = { service: 'whatsapp', space: '', container: chat, thread: chat, message: null, url: null, addressees }
  return { server: call.mcp.server, sent }
}

/** The WhatsApp MCP tools that put a message in a chat; a reaction is no message to answer. */
export const WHATSAPP_SENDS: McpSendReader = {
  tools: new Set(['send_message', 'send_file', 'send_audio_message']),
  sentIn,
}
