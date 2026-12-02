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

/** The chat a successful send wrote in; with no message id answered, the chat is the thread. */
function sentIn(call: ToolCall, result: string): McpSend | null {
  const chat = isRecord(call.input) ? (whatsappJid(call.input.recipient)?.jid ?? null) : null
  if (call.mcp === undefined || chat === null || !succeeded(result)) {
    return null
  }
  const sent = { service: 'whatsapp', space: '', container: chat, thread: chat, message: null, url: null }
  return { server: call.mcp.server, sent }
}

/** The WhatsApp MCP tools that put a message in a chat; a reaction is no message to answer. */
export const WHATSAPP_SENDS: McpSendReader = {
  tools: new Set(['send_message', 'send_file', 'send_audio_message']),
  sentIn,
}
