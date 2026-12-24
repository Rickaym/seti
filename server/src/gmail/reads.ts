import { isRecord, type RuntimeEvent, type ToolCall } from '@seti/shared'
import type { SeenMessage } from '../policy/plain-gmail-thread.js'

/** The Gmail reads whose answers name messages: their subject, sender, date and thread. */
const READS = new Set(['get_message', 'get_thread', 'search_threads'])
/** The most messages a task keeps for a turn, over all its servers. */
const KEPT = 200

/** Each task's running reads: the call's id, and the server it reads. */
const reading = new Map<string, Map<string, string>>()
/** What each task's reads said, by the server that answered and the message's id. */
const seen = new Map<string, Map<string, SeenMessage>>()

const keyOf = (server: string, messageId: string) => `${server}\n${messageId}`

const pick = (record: Record<string, unknown>, names: readonly string[]): string | null => {
  const key = Object.keys(record).find((one) => names.includes(one.toLowerCase()))
  const value = key === undefined ? undefined : record[key]
  return typeof value === 'string' && value.trim() !== '' ? value : null
}

/** The most of a message's text a read keeps, enough for its excerpt once cleaned. */
const TEXT_KEPT = 600
const ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

/** Gmail's snippet with the HTML entities it carries turned back into characters. */
const unescaped = (snippet: string) =>
  snippet.replace(/&(?:#(\d{1,6})|([a-z]{2,4}));/gi, (whole, code: string | undefined, name: string | undefined) => {
    if (code !== undefined) {
      const point = Number(code)
      return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : whole
    }
    return ENTITIES[(name ?? '').toLowerCase()] ?? whole
  })

/** The start of a message's plain text: its plain body, else its snippet; never its HTML. */
function excerptOf(record: Record<string, unknown>): string | null {
  const found = pick(record, ['plaintextbody', 'textbody', 'body'])
  const body = found === null || found.trimStart().startsWith('<') ? null : found
  const snippet = pick(record, ['snippet'])
  const text = body ?? (snippet === null ? null : unescaped(snippet))
  return text === null ? null : text.slice(0, TEXT_KEPT)
}

/** A message's facts from its own fields, or from a `headers` list of names and values. */
function factsOf(record: Record<string, unknown>, thread: string | null): SeenMessage {
  const lists: unknown[] = [record.headers, isRecord(record.payload) ? record.payload.headers : undefined]
  const headers = lists.flatMap((list): unknown[] => (Array.isArray(list) ? list : [])).filter(isRecord)
  const header = (name: string) =>
    headers.find((one) => typeof one.name === 'string' && one.name.toLowerCase() === name)?.value
  const text = (value: unknown) => (typeof value === 'string' && value.trim() !== '' ? value : null)
  return {
    subject: pick(record, ['subject']) ?? text(header('subject')),
    from: pick(record, ['from', 'sender']) ?? text(header('from')),
    date: pick(record, ['date']) ?? text(header('date')),
    thread: pick(record, ['threadid']) ?? thread,
    excerpt: excerptOf(record),
  }
}

/** The thread a record's nested messages belong to: its thread id, or its own id if it lists them. */
function threadOfChildren(record: Record<string, unknown>, thread: string | null): string | null {
  const own = pick(record, ['threadid'])
  if (own !== null) {
    return own
  }
  return Array.isArray(record.messages) && typeof record.id === 'string' ? record.id : thread
}

/** Every object in an answer with a message id and something said of it. */
function messagesIn(value: unknown, found: Map<string, SeenMessage>, depth = 0, thread: string | null = null): void {
  if (depth > 8) {
    return
  }
  if (Array.isArray(value)) {
    value.forEach((one) => {
      messagesIn(one, found, depth + 1, thread)
    })
    return
  }
  if (!isRecord(value)) {
    return
  }
  const id = [value.id, value.messageId].find((one) => typeof one === 'string') ?? null
  const facts = factsOf(value, thread)
  if (typeof id === 'string' && (facts.subject !== null || facts.from !== null)) {
    found.set(id, facts)
  }
  const inner = threadOfChildren(value, thread)
  Object.values(value).forEach((one) => {
    messagesIn(one, found, depth + 1, inner)
  })
}

/** The server a call reads mail from; null for any call that is not a Gmail read. */
const readServer = (call: ToolCall) => (call.mcp !== undefined && READS.has(call.mcp.tool) ? call.mcp.server : null)

function keep(taskId: string, server: string, text: string): void {
  let answer: unknown
  try {
    answer = JSON.parse(text)
  } catch {
    return
  }
  const found = new Map<string, SeenMessage>()
  messagesIn(answer, found)
  const messages = seen.get(taskId) ?? new Map<string, SeenMessage>()
  for (const [id, facts] of found) {
    messages.delete(keyOf(server, id))
    messages.set(keyOf(server, id), facts)
  }
  while (messages.size > KEPT) {
    messages.delete(messages.keys().next().value ?? '')
  }
  seen.set(taskId, messages)
}

function step(taskId: string, calls: Map<string, string>, event: RuntimeEvent): void {
  if (event.type === 'tool.started') {
    const server = readServer(event.call)
    if (server !== null) {
      calls.set(event.call.callId, server)
    }
  } else if (event.type === 'tool.ended') {
    const server = calls.get(event.callId)
    calls.delete(event.callId)
    if (server !== undefined && event.status === 'ok') {
      keep(taskId, server, event.result.text)
    }
  } else if (event.type === 'turn.ended') {
    calls.clear()
    seen.delete(taskId)
  }
}

/** Notes what the agent's Gmail reads said of each message, by server, until its turn ends. */
export function noteGmailReads(taskId: string, events: readonly RuntimeEvent[]): void {
  const calls = reading.get(taskId) ?? new Map<string, string>()
  for (const event of events) {
    step(taskId, calls, event)
  }
  if (calls.size === 0) {
    reading.delete(taskId)
  } else {
    reading.set(taskId, calls)
  }
}

/** What a read of this turn from `server` said of the message; null when that server said none. */
export const seenMessage = (taskId: string, server: string, messageId: string): SeenMessage | null =>
  seen.get(taskId)?.get(keyOf(server, messageId)) ?? null
