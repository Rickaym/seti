import { isRecord, type RuntimeEvent, type ToolCall } from '@seti/shared'
import type { SentMessage } from '../store/threads.js'
import { whatsappJid } from '../whatsapp/jid.js'

/** The WhatsApp MCP tools that put a message in a chat; a reaction is no message to answer. */
const SENDS = new Set(['send_message', 'send_file', 'send_audio_message'])

/** A send a WhatsApp-like tool reported as done, with the server to prove is WhatsApp's. */
export interface WhatsappSend {
  server: string
  sent: SentMessage
}

function succeeded(result: string): boolean {
  try {
    const parsed: unknown = JSON.parse(result.trim())
    return isRecord(parsed) && parsed.success === true
  } catch {
    return false
  }
}

/** The chat a successful send wrote in; with no message id answered, the chat is the thread. */
function sentIn(call: ToolCall, result: string): WhatsappSend | null {
  const chat = isRecord(call.input) ? (whatsappJid(call.input.recipient)?.jid ?? null) : null
  if (call.mcp === undefined || chat === null || !succeeded(result)) {
    return null
  }
  const sent = { service: 'whatsapp', space: '', container: chat, thread: chat, message: null, url: null }
  return { server: call.mcp.server, sent }
}

/** Tracks sends by tools named like the WhatsApp MCP server's and yields each that ended well. */
export function createWhatsappSendWatcher() {
  const pending = new Map<string, Map<string, ToolCall>>()

  return (taskId: string, events: readonly RuntimeEvent[]): WhatsappSend[] => {
    const calls = pending.get(taskId) ?? new Map<string, ToolCall>()
    pending.set(taskId, calls)
    const sent: WhatsappSend[] = []
    for (const event of events) {
      if (event.type === 'tool.started' && event.call.mcp !== undefined && SENDS.has(event.call.mcp.tool)) {
        calls.set(event.call.callId, event.call)
      }
      if (event.type !== 'tool.ended') {
        continue
      }
      const call = calls.get(event.callId)
      calls.delete(event.callId)
      const send = call !== undefined && event.status === 'ok' ? sentIn(call, event.result.text) : null
      if (send !== null) {
        sent.push(send)
      }
    }
    if (calls.size === 0) {
      pending.delete(taskId)
    }
    return sent
  }
}
