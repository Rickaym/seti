import { isRecord, type RuntimeEvent, type ToolCall } from '@seti/shared'
import type { SeenMessage } from '../policy/plain-gmail-thread.js'
import { pickFirst, seenTextOf } from './excerpt.js'

/** The Gmail reads whose answers name messages: their subject, sender, date and thread. */
const READS = new Set(['get_message', 'get_thread', 'search_threads'])
/** The most messages a task keeps for a turn, over all its servers. */
const KEPT = 200
/** The most characters of message text a task keeps for a turn, about 600 KB; oldest go first. */
export const TEXT_BUDGET = 300_000

type MailRead = Pick<NonNullable<ToolCall['mcp']>, 'server' | 'tool'>
interface TrackedMessage {
  facts: SeenMessage
  opened: boolean
}

/** Each task's running reads, by call id. Keep the tool to distinguish opening from searching. */
const reading = new Map<string, Map<string, MailRead>>()
/** What each task's reads said, by the server that answered and the message's id. */
const seen = new Map<string, Map<string, TrackedMessage>>()

const keyOf = (server: string, messageId: string) => `${server}\n${messageId}`

/** A message's facts from its own fields, or from a `headers` list of names and values. */
function factsOf(record: Record<string, unknown>, thread: string | null): SeenMessage {
  const lists: unknown[] = [record.headers, isRecord(record.payload) ? record.payload.headers : undefined]
  const headers = lists.flatMap((list): unknown[] => (Array.isArray(list) ? list : [])).filter(isRecord)
  const header = (name: string) =>
    headers.find((one) => typeof one.name === 'string' && one.name.toLowerCase() === name)?.value
  const text = (value: unknown) => (typeof value === 'string' && value.trim() !== '' ? value : null)
  return {
    subject: pickFirst(record, ['subject']) ?? text(header('subject')),
    from: pickFirst(record, ['from', 'sender']) ?? text(header('from')),
    date: pickFirst(record, ['date']) ?? text(header('date')),
    thread: pickFirst(record, ['threadid']) ?? thread,
    excerpt: seenTextOf(record),
  }
}

/** The thread a record's nested messages belong to: its thread id, or its own id if it lists them. */
function threadOfChildren(record: Record<string, unknown>, thread: string | null): string | null {
  const own = pickFirst(record, ['threadid'])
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
const mailRead = (call: ToolCall) => (call.mcp !== undefined && READS.has(call.mcp.tool) ? call.mcp : null)

/** A thread's own id can match a message id. Only count the actual messages it returned. */
function openedIds(tool: string, answer: unknown): Set<string> {
  const ids = new Set<string>()
  if (!isRecord(answer)) {
    return ids
  }
  const add = (value: unknown) => {
    if (isRecord(value)) {
      const id = value.id ?? value.messageId
      if (typeof id === 'string') {
        ids.add(id)
      }
    }
  }
  if (tool === 'get_message') {
    add(answer.message ?? answer)
  } else if (tool === 'get_thread') {
    const thread = isRecord(answer.thread) ? answer.thread : answer
    if (Array.isArray(thread.messages)) {
      thread.messages.forEach(add)
    }
  }
  return ids
}

function keep(taskId: string, { server, tool }: MailRead, text: string): void {
  let answer: unknown
  try {
    answer = JSON.parse(text)
  } catch {
    return
  }
  const found = new Map<string, SeenMessage>()
  messagesIn(answer, found)
  const opened = openedIds(tool, answer)
  const messages = seen.get(taskId) ?? new Map<string, TrackedMessage>()
  for (const [id, facts] of found) {
    const key = keyOf(server, id)
    const wasOpened = messages.get(key)?.opened === true
    messages.delete(key)
    messages.set(key, { facts, opened: wasOpened || opened.has(id) })
  }
  let chars = [...messages.values()].reduce((sum, one) => sum + (one.facts.excerpt?.text.length ?? 0), 0)
  for (const [key, one] of messages) {
    if (messages.size <= KEPT && chars <= TEXT_BUDGET) {
      break
    }
    messages.delete(key)
    chars -= one.facts.excerpt?.text.length ?? 0
  }
  seen.set(taskId, messages)
}

function step(taskId: string, calls: Map<string, MailRead>, event: RuntimeEvent): void {
  if (event.type === 'tool.started') {
    const read = mailRead(event.call)
    if (read !== null) {
      calls.set(event.call.callId, read)
    }
  } else if (event.type === 'tool.ended') {
    const read = calls.get(event.callId)
    calls.delete(event.callId)
    if (read !== undefined && event.status === 'ok') {
      keep(taskId, read, event.result.text)
    }
  } else if (event.type === 'turn.ended') {
    calls.clear()
    seen.delete(taskId)
  }
}

/** Notes what the agent's Gmail reads said of each message, by server, until its turn ends. */
export function noteGmailReads(taskId: string, events: readonly RuntimeEvent[]): void {
  const calls = reading.get(taskId) ?? new Map<string, MailRead>()
  for (const event of events) {
    step(taskId, calls, event)
  }
  if (calls.size === 0) {
    reading.delete(taskId)
  } else {
    reading.set(taskId, calls)
  }
}

/** Forgets the task's reads, as when its session ends or it is archived. */
export function forgetGmailReads(taskId: string): void {
  reading.delete(taskId)
  seen.delete(taskId)
}

const timeOf = (message: SeenMessage) => {
  const ms = message.date === null ? Number.NaN : Date.parse(message.date)
  return Number.isNaN(ms) ? Number.NEGATIVE_INFINITY : ms
}

/**
 * The newest message of a thread a read of this turn from `server` placed in it, by its date,
 * the later read on a tie; null when that server named none of the thread's messages.
 */
export function newestInThread(taskId: string, server: string, threadId: string): SeenMessage | null {
  const prefix = keyOf(server, '')
  let newest: SeenMessage | null = null
  for (const [key, { facts: message }] of seen.get(taskId) ?? []) {
    const own = key === keyOf(server, threadId)
    if (
      key.startsWith(prefix) &&
      (message.thread === threadId || own) &&
      (newest === null || timeOf(message) >= timeOf(newest))
    ) {
      newest = message
    }
  }
  return newest
}

/** What a read of this turn from `server` said of the message; null when that server said none. */
export const seenMessage = (taskId: string, server: string, messageId: string): SeenMessage | null =>
  seen.get(taskId)?.get(keyOf(server, messageId))?.facts ?? null

/** Attachment access needs an actual message or thread read in the current turn. */
export const seenAttachmentMessage = (taskId: string, server: string, messageId: string): boolean =>
  seen.get(taskId)?.get(keyOf(server, messageId))?.opened === true

/** The ids of the thread's messages that a `get_message` or `get_thread` of this turn returned. */
export function openedInThread(taskId: string, server: string, threadId: string): ReadonlySet<string> {
  const prefix = keyOf(server, '')
  const ids = new Set<string>()
  for (const [key, { facts, opened }] of seen.get(taskId) ?? []) {
    if (opened && key.startsWith(prefix) && facts.thread === threadId) {
      ids.add(key.slice(prefix.length))
    }
  }
  return ids
}

/** The subject a read of this turn gave a message of the thread; null when no read named one. */
export function seenThreadSubject(taskId: string, thread: string): string | null {
  const id = thread.toLowerCase()
  const messages = [...(seen.get(taskId)?.values() ?? [])]
  return (
    messages.find(({ facts }) => facts.subject !== null && facts.thread?.toLowerCase() === id)?.facts.subject ?? null
  )
}
