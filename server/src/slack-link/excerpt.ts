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

/** The order messages are kept in: the linked one, the thread's first, then outward from the link. */
function priority(count: number, anchor: number): number[] {
  const order = [anchor, 0]
  for (let step = 1; step < count; step++) {
    order.push(anchor + step, anchor - step)
  }
  return order.filter((at, i) => at >= 0 && at < count && order.indexOf(at) === i)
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
    if (message.text.length > left && kept.length > 0) {
      break
    }
    const cut = message.text.length > left
    kept.push({ at, message: cut ? { ...message, text: message.text.slice(0, left) } : message, cut })
    left -= Math.min(message.text.length, left)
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
  const messages = read
    .filter((message, i) => read.findIndex((one) => one.ts === message.ts) === i)
    .toSorted((a, b) => a.ts.localeCompare(b.ts, 'en'))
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
