import { isRecord, mcpToolName, messagingCallKind, type SentPlace } from '@seti/shared'
import { GMAIL_PATTERNS } from '../policy/plain-gmail-table.js'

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
export function gmailSentIn(tool: string, _input: Record<string, unknown>, result: string): SentPlace | null {
  if (messagingCallKind(GMAIL_PATTERNS, tool) !== 'send') {
    return null
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(result.trim())
  } catch {
    return null
  }
  const found = sentMessage(parsed)
  return found === null
    ? null
    : { container: found.thread, thread: found.thread, message: found.id, url: null, addressees: [] }
}

const given = (value: unknown) => typeof value === 'string' && value.trim() !== ''

/** The subject of a Gmail send that starts a thread: a send_message that answers no thread. */
export function gmailNewThreadSubject(tool: string, input: Record<string, unknown>): string | undefined {
  const starts =
    (mcpToolName(tool) ?? tool) === 'send_message' && ![input.replyThreadId, input.replyToMessageId].some(given)
  return starts && typeof input.subject === 'string' ? input.subject : undefined
}
