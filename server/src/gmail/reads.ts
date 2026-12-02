import { isRecord, type RuntimeEvent, type ToolCall } from '@seti/shared'
import type { SeenMessage } from '../policy/plain-gmail.js'

/** The Gmail reads whose answers name messages: their subject, sender and date. */
const READS = new Set(['get_message', 'get_thread', 'search_threads'])
/** The most messages a task keeps for a turn. */
const KEPT = 200

const reading = new Map<string, Set<string>>()
const seen = new Map<string, Map<string, SeenMessage>>()

const pick = (record: Record<string, unknown>, names: readonly string[]): string | null => {
  const key = Object.keys(record).find((one) => names.includes(one.toLowerCase()))
  const value = key === undefined ? undefined : record[key]
  return typeof value === 'string' && value.trim() !== '' ? value : null
}

/** A message's facts from its own fields, or from a `headers` list of names and values. */
function factsOf(record: Record<string, unknown>): SeenMessage {
  const lists: unknown[] = [record.headers, isRecord(record.payload) ? record.payload.headers : undefined]
  const headers = lists.flatMap((list): unknown[] => (Array.isArray(list) ? list : [])).filter(isRecord)
  const header = (name: string) =>
    headers.find((one) => typeof one.name === 'string' && one.name.toLowerCase() === name)?.value
  const text = (value: unknown) => (typeof value === 'string' && value.trim() !== '' ? value : null)
  return {
    subject: pick(record, ['subject']) ?? text(header('subject')),
    from: pick(record, ['from', 'sender']) ?? text(header('from')),
    date: pick(record, ['date']) ?? text(header('date')),
  }
}

/** Every object in an answer with a message id and something said of it. */
function messagesIn(value: unknown, found: Map<string, SeenMessage>, depth = 0): void {
  if (depth > 8) {
    return
  }
  if (Array.isArray(value)) {
    value.forEach((one) => {
      messagesIn(one, found, depth + 1)
    })
    return
  }
  if (!isRecord(value)) {
    return
  }
  const id = [value.id, value.messageId].find((one) => typeof one === 'string') ?? null
  const facts = factsOf(value)
  if (typeof id === 'string' && (facts.subject !== null || facts.from !== null)) {
    found.set(id, facts)
  }
  Object.values(value).forEach((one) => {
    messagesIn(one, found, depth + 1)
  })
}

const readsMail = (call: ToolCall) => call.mcp !== undefined && READS.has(call.mcp.tool)

function keep(taskId: string, text: string): void {
  let answer: unknown
  try {
    answer = JSON.parse(text)
  } catch {
    return
  }
  const messages = seen.get(taskId) ?? new Map<string, SeenMessage>()
  messagesIn(answer, messages)
  while (messages.size > KEPT) {
    messages.delete(messages.keys().next().value ?? '')
  }
  seen.set(taskId, messages)
}

function step(taskId: string, calls: Set<string>, event: RuntimeEvent): void {
  if (event.type === 'tool.started' && readsMail(event.call)) {
    calls.add(event.call.callId)
  } else if (event.type === 'tool.ended' && calls.delete(event.callId) && event.status === 'ok') {
    keep(taskId, event.result.text)
  } else if (event.type === 'turn.ended') {
    calls.clear()
    seen.delete(taskId)
  }
}

/** Notes what the agent's Gmail reads said of each message, until its turn ends. */
export function noteGmailReads(taskId: string, events: readonly RuntimeEvent[]): void {
  const calls = reading.get(taskId) ?? new Set<string>()
  for (const event of events) {
    step(taskId, calls, event)
  }
  if (calls.size === 0) {
    reading.delete(taskId)
  } else {
    reading.set(taskId, calls)
  }
}

/** What a read of this turn said of the message; null when Seti saw none. */
export const seenMessage = (taskId: string, messageId: string): SeenMessage | null =>
  seen.get(taskId)?.get(messageId) ?? null
