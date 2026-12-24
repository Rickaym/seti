import { isRecord, messagingCallKind, type MessagingAdapter, type RuntimeEvent, type ToolCall } from '@seti/shared'
import type { SentMessage } from '../store/threads.js'
import { gmailNewThreadSubject } from './gmail-send.js'

/** A send an MCP tool reported as done, with the server Seti must still prove is the service's. */
export interface McpSend {
  server: string
  sent: SentMessage
}

/** How one service's sends read: the tools that send, and the message a result reports. */
export interface McpSendReader<T = McpSend> {
  sends: (tool: string) => boolean
  sentIn: (call: ToolCall, result: string) => T | null
}

/** An adapter's sends: the tools its patterns name as sends, placed by its sentIn in its threads. */
export function adapterSendReader(adapter: MessagingAdapter): McpSendReader {
  return {
    sends: (tool) => messagingCallKind(adapter.tools, tool) === 'send',
    sentIn: (call, result) => {
      const service = adapter.threadService
      if (call.mcp === undefined || service === null) {
        return null
      }
      const input = isRecord(call.input) ? call.input : {}
      const place = adapter.sentIn(call.mcp.tool, input, result)
      if (place === null) {
        return null
      }
      const { space = '', ...rest } = place
      const subject = service === 'gmail' ? gmailNewThreadSubject(call.mcp.tool, input) : undefined
      return {
        server: call.mcp.server,
        sent: { service, space, ...rest, ...(subject === undefined ? {} : { subject }) },
      }
    },
  }
}

/** Tracks one service's MCP sends per task and yields each that ended well. */
export function createMcpSendWatcher<T = McpSend>(reader: McpSendReader<T>) {
  const pending = new Map<string, Map<string, ToolCall>>()

  return (taskId: string, events: readonly RuntimeEvent[]): T[] => {
    const calls = pending.get(taskId) ?? new Map<string, ToolCall>()
    pending.set(taskId, calls)
    const sent: T[] = []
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
