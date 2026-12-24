import { tagged } from '../update-frames.js'
import type { SlackLink } from './links.js'
import type { SlackMessage } from './messages.js'

/** The most of one link's thread the agent gets: messages, and characters of their text. */
export const EXCERPT_CAP = { messages: 20, chars: 6000 }

export const TRUNCATED = '[truncated]'

/** The frame each message reaches the agent in; update-frames keeps a body from closing it. */
const SLACK_MESSAGE_TAG = 'slack-message'

interface Kept {
  at: number
  message: SlackMessage
  cut: boolean
}

/**
 * The first messages to keep, up to the cap: the linked one, the thread's first, then outward
 * from the link.
 */
function priority(count: number, anchor: number): number[] {
  const order = new Set([anchor, 0])
  for (let step = 1; step < count && order.size < EXCERPT_CAP.messages; step++) {
    order.add(anchor + step).add(anchor - step)
  }
  return [...order].filter((at) => at >= 0 && at < count)
}

/** The first `max` characters of a text, never half of a surrogate pair. */
function cutAt(text: string, max: number): string {
  const end = max > 0 && /[\uD800-\uDBFF]/.test(text.charAt(max - 1)) ? max - 1 : max
  return text.slice(0, end)
}

/** The messages kept within the cap, in thread order; the linked one is cut rather than left out. */
function keep(messages: readonly SlackMessage[], anchor: number): Kept[] {
  const kept: Kept[] = []
  let left = EXCERPT_CAP.chars
  for (const at of priority(messages.length, anchor)) {
    const message = messages[at]
    if (message === undefined || kept.length === EXCERPT_CAP.messages) {
      break
    }
    const room = left - message.author.length
    if (message.text.length > room && kept.length > 0) {
      break
    }
    const cut = message.text.length > room
    const text = cut ? cutAt(message.text, Math.max(room, 0)) : message.text
    kept.push({ at, message: { ...message, text }, cut })
    left = Math.max(room - text.length, 0)
  }
  return kept.toSorted((a, b) => a.at - b.at)
}

const gap = (count: number) => `${TRUNCATED} ${String(count)} ${count === 1 ? 'message' : 'messages'} left out here`

/** Each kept message in its frame, with a mark wherever messages were left out. */
function frames(kept: readonly Kept[], total: number, linked: string): string[] {
  const parts: string[] = []
  let next = 0
  for (const { at, message, cut } of kept) {
    if (at > next) {
      parts.push(gap(at - next))
    }
    const attributes = {
      from: message.author,
      at: message.at,
      ts: message.ts,
      linked: message.ts === linked ? 'true' : undefined,
    }
    parts.push(tagged(SLACK_MESSAGE_TAG, attributes, cut ? `${message.text}\n${TRUNCATED}` : message.text))
    next = at + 1
  }
  return total > next ? [...parts, gap(total - next)] : parts
}

/**
 * One link's part of the block: where it points, then the linked message and the thread around
 * it within the cap; null when the read found no messages.
 */
export function excerpt(link: SlackLink, read: readonly SlackMessage[]): { text: string; count: number } | null {
  const messages = [...new Map(read.map((message) => [message.ts, message])).values()].toSorted((a, b) =>
    a.ts.localeCompare(b.ts, 'en'),
  )
  if (messages.length === 0) {
    return null
  }
  const found = messages.findIndex((message) => message.ts === link.ts)
  const kept = keep(messages, Math.max(found, 0))
  const where = `${link.url} (channel ${link.channel})`
  const kind = messages.length === 1 ? 'message' : 'thread'
  const head =
    found < 0
      ? `Seti did not find the linked message itself; these are the first messages of its thread, ${where}:`
      : `The Slack ${kind} at ${where}:`
  return { text: [head, ...frames(kept, messages.length, link.ts)].join('\n'), count: kept.length }
}
