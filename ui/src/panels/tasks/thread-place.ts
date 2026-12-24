import type { ListedThread, ThreadInput } from '@seti/shared'
import { fullTime } from '@/lib/time'

const WHATSAPP_PERSON = /^(\d+)@/
const SLACK_TS = /^(\d{10})\.\d{6}$/

const isGroup = (thread: ListedThread) => thread.channel.endsWith('@g.us')

/**
 * The kind of a follow Seti names by its title, as a small label beside it: Gmail, WhatsApp group
 * or WhatsApp chat; null for a Slack follow and for a follow without a title.
 */
export function threadKind(thread: ListedThread): string | null {
  if (thread.title === null) {
    return null
  }
  if (thread.service === 'gmail') {
    return 'Gmail'
  }
  if (thread.service === 'whatsapp') {
    return isGroup(thread) ? 'WhatsApp group' : 'WhatsApp chat'
  }
  return null
}

/** The chat a follow is in: a Slack channel by name, a WhatsApp chat by number, or Gmail. */
function chatOf(thread: ListedThread): string {
  if (thread.service === 'gmail') {
    return 'Gmail thread'
  }
  if (thread.service === 'whatsapp') {
    const person = WHATSAPP_PERSON.exec(thread.channel)?.[1]
    return isGroup(thread) || person === undefined ? 'WhatsApp group' : `WhatsApp +${person}`
  }
  return thread.channel_name === null ? `channel ${thread.channel}` : `#${thread.channel_name}`
}

/** When the thread started: a Slack thread's own ts, else when Seti began following it. */
function startOf(thread: ListedThread): { iso: string; known: boolean } {
  const seconds = SLACK_TS.exec(thread.thread)?.[1]
  return seconds === undefined
    ? { iso: thread.created_at, known: false }
    : { iso: new Date(Number(seconds) * 1000).toISOString(), known: true }
}

/** A short moment: the time today, else the day and time. */
function shortTime(iso: string, now: number): string {
  const at = new Date(iso)
  const today = at.toDateString() === new Date(now).toDateString()
  return today
    ? at.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
    : at.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

/** Whether the follow is one thread in a chat, not the whole chat; a Gmail follow always is. */
const oneThread = (thread: ListedThread) => thread.service === 'gmail' || thread.thread !== thread.channel

/**
 * Where a follow is, so two threads in one channel read apart: a Gmail thread by its subject
 * and a WhatsApp chat by its name when Seti knows them, `#deploys` for the whole channel,
 * `#deploys, thread 14:03` for a thread there, `Gmail thread 14:03`.
 */
export function threadPlace(thread: ListedThread, now: number): string {
  if (threadKind(thread) !== null && thread.title !== null) {
    return thread.title
  }
  const chat = chatOf(thread)
  if (!oneThread(thread)) {
    return chat
  }
  const time = shortTime(startOf(thread).iso, now)
  return thread.service === 'gmail' ? `${chat} ${time}` : `${chat}, thread ${time}`
}

/** The ids behind a follow's place and when its thread started, for its tooltip. */
function idsHint(thread: ListedThread): string {
  if (thread.service === 'whatsapp') {
    return `The chat ${thread.channel}`
  }
  const start = startOf(thread)
  const when = `${start.known ? 'started' : 'followed since'} ${fullTime(start.iso)}`
  if (thread.service === 'gmail') {
    return `The thread ${thread.thread}, ${when}`
  }
  const channel = thread.channel_name === null ? `${thread.channel}, name not seen yet` : thread.channel
  return oneThread(thread) ? `A thread in ${channel}, ${when}` : `The whole channel ${channel}`
}

/** A follow's whole title and kind when it has one, then its ids, for its tooltip. */
export function threadHint(thread: ListedThread): string {
  const kind = threadKind(thread)
  return kind === null || thread.title === null ? idsHint(thread) : `${kind}: ${thread.title}. ${idsHint(thread)}`
}

/** How an update names a titled thread of each kind, before its quoted title. */
const NAMED_PLACES: Readonly<Record<string, string>> = {
  Gmail: 'the Gmail thread',
  'WhatsApp group': 'the WhatsApp group',
  'WhatsApp chat': 'the WhatsApp chat with',
}

/** A thread update's title naming its thread by the followed thread's title, when it has one. */
export function namedUpdateTitle(input: ThreadInput, thread: ListedThread | null): string {
  const kind = thread === null ? null : threadKind(thread)
  if (thread === null || kind === null || thread.title === null) {
    return input.title
  }
  const where = `${NAMED_PLACES[kind] ?? kind} "${thread.title}"`
  return input.kind === 'reply' ? `${input.subject} replied in ${where}` : `Seti cannot read ${where} you follow`
}
