import { plainLine, type FollowedThread } from '@seti/shared'
import { currentRequestSource } from '../access.js'
import { seenThreadSubject } from '../gmail/reads.js'
import { cache } from '../redis.js'
import { redactSecrets } from '../scrub.js'
import type { SentMessage } from '../store/threads.js'
import { whatsappNames } from '../store/whatsapp-names.js'

/** The longest title Seti shows for a followed thread. */
const TITLE_MAX = 80
/** How long a remembered subject outlives its last sighting, in Redis when Redis is on. */
const TITLE_TTL_S = 30 * 86_400
/** The most subjects one process holds in memory, the least recently seen dropped first. */
const MEMORY_MAX = 2000
/** A word and a colon a subject starts with, such as `Re:` or `Fw[2]:`. */
const LEADING_MARK = /^([a-z]{2,4})(?:\[\d+\])?\s*:/i
/** The reply and forward marks mail clients write, in the languages they write them. */
const MAIL_MARKS = new Set(['re', 'fw', 'fwd', 'aw', 'wg', 'sv', 'vs', 'antw', 'tr', 'rv'])

/** A subject without the reply and forward marks at its start. */
function withoutMarks(subject: string): string {
  let rest = subject.trim()
  let found = LEADING_MARK.exec(rest)
  while (found !== null && MAIL_MARKS.has((found[1] ?? '').toLowerCase())) {
    rest = rest.slice(found[0].length).trimStart()
    found = LEADING_MARK.exec(rest)
  }
  return rest
}

/** Outside text as a title: one line, no hidden characters, secrets redacted, capped; else null. */
export function plainTitle(raw: string): string | null {
  const title = plainLine(redactSecrets(raw), TITLE_MAX).trim()
  return title === '' ? null : title
}

/** A mail subject as a thread's title, without the Re: and Fwd: marks replies add. */
export function mailTitle(raw: string): string | null {
  return plainTitle(withoutMarks(plainLine(raw, 400)))
}

/** Subjects of followed Gmail threads, by lower-case thread id; Seti keeps no subject in Postgres. */
const memory = new Map<string, string>()

const keyOf = (thread: string) => `thread-title:gmail:${thread.toLowerCase()}`

function hold(thread: string, title: string): void {
  const key = thread.toLowerCase()
  memory.delete(key)
  memory.set(key, title)
  while (memory.size > MEMORY_MAX) {
    memory.delete(memory.keys().next().value ?? '')
  }
}

/**
 * The subjects of followed Gmail threads (THR-17): kept in memory and, when Redis is on, there
 * too, so a restart keeps them; the Gmail reader fills them again on its next read.
 */
export const gmailTitles = {
  /** Remembers a thread's subject as its title; a subject that cleans to nothing is ignored. */
  remember: async (thread: string, subject: string): Promise<void> => {
    const title = mailTitle(subject)
    if (title === null) {
      return
    }
    const known = memory.get(thread.toLowerCase())
    hold(thread, title)
    if (known !== title) {
      await cache.set(keyOf(thread), title, TITLE_TTL_S)
    }
  },
  /** The titles Seti knows of these threads, by the ids as given; an unknown thread is absent. */
  of: async (threads: readonly string[]): Promise<Map<string, string>> => {
    const found = new Map<string, string>()
    const missing = [...new Set(threads)].filter((thread) => {
      const title = memory.get(thread.toLowerCase())
      if (title !== undefined) {
        found.set(thread, title)
      }
      return title === undefined
    })
    const cached = await cache.getMany<string>(missing.map(keyOf))
    missing.forEach((thread, index) => {
      const title = cached[index]
      if (typeof title === 'string') {
        hold(thread, title)
        found.set(thread, title)
      }
    })
    return found
  },
}

/** Remembers the subject a Gmail send gave, or else one a read of its thread this turn gave. */
export async function learnSentTitle(taskId: string, sent: SentMessage): Promise<void> {
  const subject = sent.service === 'gmail' ? (sent.subject ?? seenThreadSubject(taskId, sent.thread)) : null
  if (subject !== null) {
    await gmailTitles.remember(sent.thread, subject)
  }
}

/** Whether the request may read an agent's thread titles: not a mod, device or other agent. */
function readsTitles(taskId: string): boolean {
  const source = currentRequestSource()
  if (source?.via === 'agent') {
    return source.taskId === taskId
  }
  return source?.via !== 'mod' && source?.via !== 'device'
}

type Titled = Pick<FollowedThread, 'service' | 'channel' | 'thread'>

/** A WhatsApp chat's name as a title, or a Gmail thread's subject; null when Seti knows neither. */
async function titlesOf(rows: readonly Titled[]): Promise<(string | null)[]> {
  const of = (service: string) => rows.filter((row) => row.service === service)
  const [mail, chats] = await Promise.all([
    gmailTitles.of(of('gmail').map((row) => row.thread)),
    whatsappNames.of(of('whatsapp').map((row) => row.channel)),
  ])
  return rows.map((row) => {
    if (row.service === 'gmail') {
      return mail.get(row.thread) ?? null
    }
    const name = row.service === 'whatsapp' ? chats.get(row.channel)?.name : null
    return name === null || name === undefined ? null : plainTitle(name)
  })
}

/** One agent's follows with their titles, for a reader that may see them; else each title is null. */
export async function withTitles<T extends Titled>(
  taskId: string,
  rows: readonly T[],
): Promise<(T & { title: string | null })[]> {
  const found = readsTitles(taskId) ? await titlesOf(rows) : []
  return rows.map((row, index) => ({ ...row, title: found[index] ?? null }))
}
