import type { FollowedThread } from '@seti/shared'
import { now } from '../db.js'
import { redactSecrets } from '../scrub.js'
import { threadReaders } from '../store/thread-readers.js'
import { threadReplies } from '../store/thread-replies.js'
import { REPLY_KEEP_MS } from './expiry.js'
import { threadMessages, type GmailMessage } from './gmail-thread.js'
import { TEXT_MAX } from './intake.js'

/** How often Seti reads followed Gmail threads, while the user has Mail replies on. */
export const MAIL_READ_EVERY_MS = 5 * 60_000
/** Followed threads one read takes, the least recently read first. */
const MAIL_READS_PER_RUN = 20
const SERVICE = 'gmail'
/** Labels of mail the user's own account wrote: the agent's sends and the user's. */
const OWN = ['SENT', 'DRAFT']

/** A connection to the Gmail MCP server for one read. */
export interface GmailSession {
  /** The get_thread answer for one thread id. */
  thread: (id: string) => Promise<unknown>
  close: () => Promise<void>
}

/** A message that may reach the agent: newer than its follow and its records, by someone else. */
async function isReply(follow: FollowedThread, message: GmailMessage, at: string): Promise<boolean> {
  const oldest = Math.max(Date.parse(follow.created_at), Date.parse(at) - REPLY_KEEP_MS)
  if (message.at === null || message.at <= oldest) {
    return false
  }
  if (message.labels.some((label) => OWN.includes(label))) {
    return false
  }
  return !(await threadReplies.isAgentSend(SERVICE, follow.channel, message.id))
}

async function readThread(session: GmailSession, follow: FollowedThread, at: string): Promise<number> {
  let queued = 0
  for (const message of threadMessages(await session.thread(follow.thread))) {
    if (!(await isReply(follow, message, at))) {
      continue
    }
    const msg = {
      service: SERVICE,
      container: follow.channel,
      thread: follow.thread,
      message: message.id,
      author: message.from ?? 'an unknown sender',
      author_name: message.from_name,
      bot: message.auto,
      text: message.text,
      direct: false,
      quotes_own: false,
    }
    const text = redactSecrets(message.text).slice(0, TEXT_MAX)
    if (await threadReplies.add({ follow: follow.id, msg, text, url: null }, at)) {
      queued += 1
    }
  }
  return queued
}

/**
 * Reads new mail in the Gmail threads agents follow, while the user has Mail replies on, and
 * queues each reply for routing (THR-11). Returns how many it queued.
 */
export async function readMailReplies(open: () => Promise<GmailSession | null>, at = now()): Promise<number> {
  if (!(await threadReaders.get(SERVICE)).enabled) {
    return 0
  }
  const due = await threadReaders.due(SERVICE, MAIL_READS_PER_RUN)
  const session = due.length === 0 ? null : await open()
  if (session === null) {
    return 0
  }
  let queued = 0
  try {
    for (const follow of due) {
      try {
        queued += await readThread(session, follow, at)
      } catch {
        process.stderr.write(`threads: could not read the Gmail thread of follow ${String(follow.id)}\n`)
      }
      await threadReaders.read(SERVICE, follow.id, at)
    }
  } finally {
    await session.close()
  }
  return queued
}
