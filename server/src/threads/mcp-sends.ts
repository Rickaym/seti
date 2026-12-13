import { isRecord, messagingCallKind, type MessagingAdapter, type RuntimeEvent, type ToolCall } from '@seti/shared'
import type { SentMessage } from '../store/threads.js'

/** A send an MCP tool reported as done, with the server Seti must still prove is the service's. */
export interface McpSend {
  server: string
  sent: SentMessage
}

/** How one service's sends read: the tools that send, and the message a result reports. */
export interface McpSendReader {
  sends: (tool: string) => boolean
  sentIn: (call: ToolCall, result: string) => McpSend | null
}

/** An adapter's sends: the tools its patterns name as sends, placed by its sentIn in its threads. */
export function adapterSendReader(adapter: MessagingAdapter): McpSendReader {
  return {
    sends: (tool) => messagingCallKind(adapter.tools, tool) === 'send',
    sentIn: (call, result) => {
      if (call.mcp === undefined) {
        return null
      }
      const place = adapter.sentIn(call.mcp.tool, isRecord(call.input) ? call.input : {}, result)
      if (place === null) {
        return null
      }
      const { space = '', ...rest } = place
      return { server: call.mcp.server, sent: { service: adapter.threadService, space, ...rest } }
    },
  }
}

/** Tracks one service's MCP sends per task and yields each that ended well. */
export function createMcpSendWatcher(reader: McpSendReader) {
  const pending = new Map<string, Map<string, ToolCall>>()

  return (taskId: string, events: readonly RuntimeEvent[]): McpSend[] => {
    const calls = pending.get(taskId) ?? new Map<string, ToolCall>()
    pending.set(taskId, calls)
    const sent: McpSend[] = []
    for (const event of events) {
      if (event.type === 'tool.started' && event.call.mcp !== undefined && reader.sends(event.call.mcp.tool)) {
        calls.set(event.call.callId, event.call)
      }
      if (event.type !== 'tool.ended') {
        continue
      }
      const call = calls.get(event.callId)
      calls.delete(event.callId)
      const send = call !== undefined && event.status === 'ok' ? reader.sentIn(call, event.result.text) : null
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
