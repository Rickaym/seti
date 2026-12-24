import type { FollowedThread } from '@seti/shared'
import { currentRequestSource } from '../access.js'
import { seenThreadSubject } from '../gmail/reads.js'
import { threadFollows, type SentMessage } from '../store/threads.js'
import { whatsappNames } from '../store/whatsapp-names.js'
import { gmailTitles, plainTitle } from './titles.js'

type Titled = Pick<FollowedThread, 'service' | 'channel' | 'thread'>

/**
 * Remembers a subject for a Gmail send's thread: one a read of the thread this turn gave, else
 * the subject of a send that started the thread, which never replaces a title Seti knows.
 */
export async function learnSentTitle(taskId: string, sent: SentMessage): Promise<void> {
  if (sent.service !== 'gmail') {
    return
  }
  const read = seenThreadSubject(taskId, sent.thread)
  if (read !== null) {
    await gmailTitles.remember(sent.thread, read)
  } else if (sent.subject !== undefined) {
    await gmailTitles.offer(sent.thread, sent.subject)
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

/** A thread's title for the following agent's own turn, which the stored update never holds. */
export async function threadTitleOf(thread: Titled): Promise<string | null> {
  const [title] = await titlesOf([thread])
  return title ?? null
}

/**
 * Forgets the subjects of Gmail threads no live follow of an agent that is not archived holds:
 * those held in memory, those left since `since`, and those of an agent about to be deleted.
 */
export async function forgetUnfollowedTitles(since: string, deleting: string | null = null): Promise<void> {
  const candidates = [
    ...gmailTitles.held(),
    ...(await threadFollows.gmailLeftSince(since)),
    ...(deleting === null ? [] : await threadFollows.gmailOf(deleting)),
  ]
  await gmailTitles.forget(await threadFollows.gmailUnfollowed(candidates, deleting))
}
