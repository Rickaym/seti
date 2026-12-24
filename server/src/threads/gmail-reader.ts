import type { FollowedThread, ThreadInput } from '@seti/shared'
import { now } from '../db.js'
import { errorText } from '../error-text.js'
import { deliverInputs } from '../inputs.js'
import { plainReason } from '../mcp-rpc.js'
import { redactSecrets } from '../scrub.js'
import { threadReaders } from '../store/thread-readers.js'
import { threadReplies } from '../store/thread-replies.js'
import { REPLY_KEEP_MS } from './expiry.js'
import { GmailReadError } from './gmail-mcp.js'
import { gmailPlace } from './gmail-source.js'
import { threadMessages, type GmailMessage } from './gmail-thread.js'
import { TEXT_MAX } from './intake.js'
import { gmailTitles } from './titles.js'

/** How often Seti reads followed Gmail threads, while the user has Mail replies on. */
export const MAIL_READ_EVERY_MS = 5 * 60_000
/** Followed threads one read takes, the least recently read first. */
const MAIL_READS_PER_RUN = 20
const SERVICE = 'gmail'
/** Labels of mail the user's own account wrote: the agent's sends and the user's. */
const OWN = ['SENT', 'DRAFT']
const NO_SIGN_IN = 'The host has no Gmail sign-in Seti can read with'

/** A connection to the Gmail MCP server for one read. */
export interface GmailSession {
  /** The get_thread answer for one thread id. */
  thread: (id: string) => Promise<unknown>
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
  const messages = threadMessages(await session.thread(follow.thread))
  const subject = messages.find((message) => message.subject !== null)?.subject ?? null
  if (subject !== null) {
    await gmailTitles.remember(follow.thread, subject)
  }
  for (const message of messages) {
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
      quotes: null,
    }
    const text = redactSecrets(message.text).slice(0, TEXT_MAX)
    if (await threadReplies.add({ follow: follow.id, msg, text, url: null }, at)) {
      queued += 1
    }
  }
  return queued
}

function reasonOf(e: unknown): string {
  if (e instanceof GmailReadError) {
    return e.message
  }
  return `Seti could not reach Google's Gmail server: ${plainReason(errorText(e))}`
}

/** The one line an agent gets when Seti cannot read its Gmail thread, held for its next turn. */
const unreadable = (follow: FollowedThread, where: string, reason: string, at: string): ThreadInput => ({
  source: 'thread',
  kind: 'unreadable',
  subject: 'Seti',
  title: `Seti cannot read ${where} you follow`,
  body: `Seti cannot read new mail in ${where}, so replies there do not reach you: ${reason}`,
  url: null,
  service: SERVICE,
  channel: follow.channel,
  thread: follow.thread,
  message: '',
  from: 'seti',
  bot: false,
  follow_id: follow.id,
  received_at: at,
  delivery: 'with_message',
})

/** Notes a failed read on the follow, and tells its agent once while the reason stays the same. */
async function failed(follow: FollowedThread, reason: string, at: string): Promise<void> {
  process.stderr.write(`threads: could not read the Gmail thread of follow ${String(follow.id)}: ${reason}\n`)
  if ((await threadReaders.read(follow.id, at, reason)) !== reason) {
    await deliverInputs(follow.task_id, [unreadable(follow, await gmailPlace(follow.thread), reason, at)])
  }
}

async function open(start: () => Promise<GmailSession | null>): Promise<GmailSession | string> {
  try {
    return (await start()) ?? NO_SIGN_IN
  } catch (e) {
    return reasonOf(e)
  }
}

/**
 * Reads new mail in the Gmail threads agents follow, while the user has Mail replies on, and
 * queues each reply for routing (THR-11). Notes each run and why a read failed (THR-15).
 * Returns how many it queued.
 */
export async function readMailReplies(start: () => Promise<GmailSession | null>, at = now()): Promise<number> {
  if (!(await threadReaders.get(SERVICE)).enabled) {
    return 0
  }
  const due = await threadReaders.due(SERVICE, MAIL_READS_PER_RUN)
  const session = due.length === 0 ? NO_SIGN_IN : await open(start)
  let queued = 0
  let read = false
  let error: string | null = null
  for (const follow of due) {
    try {
      if (typeof session === 'string') {
        throw new GmailReadError(session)
      }
      queued += await readThread(session, follow, at)
      await threadReaders.read(follow.id, at, null)
      read = true
    } catch (e) {
      error = reasonOf(e)
      await failed(follow, error, at)
    }
  }
  await threadReaders.ran(SERVICE, at, read, error)
  return queued
}
