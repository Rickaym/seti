import { isRecord, type RuntimeEvent, type ToolCall } from '@seti/shared'
import { shellCommand } from '../outward.js'
import { slackAnswerPlace } from '../slack/sent.js'
import type { SentMessage } from '../store/threads.js'

const MCP_SEND = /(?:^|_)send_message$/i
const SLACK = /slack/i
const SHELL_SEND = /\bchat\.postMessage\b/

/** A send_message of an MCP server or tool named for Slack, or chat.postMessage from the shell. */
function sendsSlackMessage(call: ToolCall): boolean {
  if (call.mcp !== undefined) {
    return MCP_SEND.test(call.mcp.tool) && SLACK.test(`${call.mcp.server} ${call.mcp.tool}`)
  }
  return SHELL_SEND.test(shellCommand(call))
}

/** The Slack message a send that ended well reported; null when its answer names none. */
function slackSent(call: ToolCall, result: string): SentMessage | null {
  const place = slackAnswerPlace(isRecord(call.input) ? call.input : {}, result)
  if (place === null) {
    return null
  }
  const { space = '', container, thread, message, url } = place
  return { service: 'slack', space, container, thread, message, url }
}

/**
 * Tracks the Slack sends Seti knows by their tool's name, a connector's included, or from the
 * shell, with no server proof, and yields each message a send that ended well reported. The
 * messaging adapters follow the sends of servers that prove what they are.
 */
export function createSlackSendWatcher() {
  const pending = new Map<string, Map<string, ToolCall>>()

  return (taskId: string, events: readonly RuntimeEvent[]): SentMessage[] => {
    const calls = pending.get(taskId) ?? new Map<string, ToolCall>()
    pending.set(taskId, calls)
    const sent: SentMessage[] = []
    for (const event of events) {
      if (event.type === 'tool.started' && sendsSlackMessage(event.call)) {
        calls.set(event.call.callId, event.call)
      }
      if (event.type !== 'tool.ended') {
        continue
      }
      const call = calls.get(event.callId)
      calls.delete(event.callId)
      const message = call !== undefined && event.status === 'ok' ? slackSent(call, event.result.text) : null
      if (message !== null) {
        sent.push(message)
      }
    }
    if (calls.size === 0) {
      pending.delete(taskId)
    }
    return sent
  }
}
