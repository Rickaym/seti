import type { ListedThread } from '@seti/shared'
import { fullTime } from '@/lib/time'

const WHATSAPP_PERSON = /^(\d+)@/
const SLACK_TS = /^(\d{10})\.\d{6}$/

/** The chat a follow is in: a Slack channel by name, a WhatsApp chat by number, or Gmail. */
function chatOf(thread: ListedThread): string {
  if (thread.service === 'gmail') {
    return 'Gmail thread'
  }
  if (thread.service === 'whatsapp') {
    const person = WHATSAPP_PERSON.exec(thread.channel)?.[1]
    return thread.channel.endsWith('@g.us') || person === undefined ? 'WhatsApp group' : `WhatsApp +${person}`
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
 * Where a follow is, so two threads in one channel read apart: `#deploys` for the whole channel,
 * `#deploys, thread 14:03` for a thread there, `Gmail thread 14:03`.
 */
export function threadPlace(thread: ListedThread, now: number): string {
  const chat = chatOf(thread)
  if (!oneThread(thread)) {
    return chat
  }
  const time = shortTime(startOf(thread).iso, now)
  return thread.service === 'gmail' ? `${chat} ${time}` : `${chat}, thread ${time}`
}

/** The ids behind a follow's place and when its thread started, for its tooltip. */
export function threadHint(thread: ListedThread): string {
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
