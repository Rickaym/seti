import { isRecord, type ToolCall } from '@seti/shared'
import type { McpSend, McpSendReader } from './mcp-sends.js'

const GMAIL_ID = /^[0-9a-f]{8,32}$/i

const idOf = (value: unknown): string | null => (typeof value === 'string' && GMAIL_ID.test(value) ? value : null)

/** The first object in an answer that names a message id and its thread id, as Gmail's API does. */
function sentMessage(value: unknown, depth = 0): { id: string; thread: string } | null {
  if (depth > 4 || !isRecord(value)) {
    return null
  }
  const id = idOf(value.id) ?? idOf(value.messageId)
  const thread = idOf(value.threadId)
  if (id !== null && thread !== null) {
    return { id, thread }
  }
  for (const inner of Object.values(value)) {
    const found = sentMessage(inner, depth + 1)
    if (found !== null) {
      return found
    }
  }
  return null
}

/** The Gmail thread a send, reply or forward put a message in; null when the result names none. */
function sentIn(call: ToolCall, result: string): McpSend | null {
  if (call.mcp === undefined) {
    return null
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(result.trim())
  } catch {
    return null
  }
  const found = sentMessage(parsed)
  if (found === null) {
    return null
  }
  const sent = {
    service: 'gmail',
    space: '',
    container: found.thread,
    thread: found.thread,
    message: found.id,
    url: null,
  }
  return { server: call.mcp.server, sent }
}

const GMAIL_SEND_TOOLS = new Set(['send_message', 'reply', 'forward'])

/** The Gmail MCP tools that put mail in front of people. */
export const GMAIL_SENDS: McpSendReader = { sends: (tool) => GMAIL_SEND_TOOLS.has(tool), sentIn }
