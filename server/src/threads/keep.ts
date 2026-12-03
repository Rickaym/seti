import type {
  AuditDetail,
  FollowDefault,
  FollowedThread,
  FollowLifetime,
  ListedThread,
  followAddInput,
} from '@seti/shared'
import type { z } from 'zod'
import { audit } from '../audit.js'
import { now } from '../db.js'
import { refuseAgent } from '../ea-guard.js'
import { HttpError } from '../http.js'
import { threadFollows, type StoredThread, type ThreadWays } from '../store/threads.js'
import { requireTask } from '../tasks.js'
import { stopOverCap, THREAD_CAP } from './follow.js'
import { gmailLogin } from './gmail-client.js'
import { placeOf } from './place.js'

/** What only the user, or the EA on the user's word, changes, as refusals name it. */
export const KEEP_WORDS = 'add follows or change how long they last'

const LIFETIME_WORDS: Readonly<Record<FollowLifetime, string>> = {
  day: 'a day after its last message, a week at most',
  week: 'a week after its last message, 30 days at most',
  kept: 'until someone stops it',
}

const placeWords = (follow: Pick<FollowedThread, 'service' | 'channel' | 'thread' | 'every'>) => {
  if (follow.service === 'gmail') {
    return `gmail thread ${follow.thread}`
  }
  return follow.every || follow.thread === follow.channel
    ? `${follow.service} chat ${follow.channel}`
    : `${follow.service} ${follow.channel} thread ${follow.thread}`
}

const WAYS_WORDS = {
  slack_replies: 'Waits for Replies on a Slack webhook',
  slack_dms: 'Waits for DMs on a Slack webhook',
  whatsapp_groups: 'Waits for Groups on the WhatsApp webhook',
  whatsapp_chats: 'Waits for Chats on the WhatsApp webhook',
} as const

/** The switch a follow's messages come in by, for a webhook service. */
function wayOf(follow: StoredThread): keyof typeof WAYS_WORDS | null {
  if (follow.service === 'slack') {
    return follow.channel.startsWith('D') ? 'slack_dms' : 'slack_replies'
  }
  if (follow.service === 'whatsapp') {
    return follow.channel.endsWith('@g.us') ? 'whatsapp_groups' : 'whatsapp_chats'
  }
  return null
}

/** Why no message can reach a follow now, by the switch it needs; null when one can. */
function waitingFor(follow: StoredThread, ways: ThreadWays, signedIn: boolean): string | null {
  if (follow.service === 'gmail') {
    if (!ways.mail) {
      return 'Waits for Mail replies on the Channels page'
    }
    return signedIn ? null : 'Waits for a Gmail sign-in Seti can read with'
  }
  const way = wayOf(follow)
  return way === null || ways[way] ? null : WAYS_WORDS[way]
}

/** The agent's follows, each with why nothing can reach it when that is so (THR-8, THR-13). */
export async function listFollows(taskId: string): Promise<ListedThread[]> {
  const task = await requireTask(taskId)
  const rows = await threadFollows.forTask(task.id)
  const ways = await threadFollows.ways()
  const signedIn = gmailLogin() !== undefined
  return rows.map((row) => ({ ...row, waiting: row.stopped_at === null ? waitingFor(row, ways, signedIn) : null }))
}

/** Throws unless the agent keeps fewer than the cap, leaving out the follow that changes. */
async function roomToKeep(taskId: string, title: string, except = 0): Promise<void> {
  if ((await threadFollows.keptCount(taskId, except)) >= THREAD_CAP) {
    throw new HttpError(409, `${title} keeps ${String(THREAD_CAP)} follows already; stop one or give it a lifetime`)
  }
}

async function auditLifetime(taskId: string, summary: string, detail: AuditDetail): Promise<void> {
  await audit.record({
    actor: 'user',
    kind: 'task.thread_followed',
    subject_type: 'task',
    subject_id: taskId,
    summary,
    detail,
  })
}

/** Has an agent follow a channel, chat or thread the user chose, Kept unless told (THR-13). */
export async function addFollow(taskId: string, input: z.output<typeof followAddInput>): Promise<ListedThread> {
  refuseAgent(KEEP_WORDS)
  const task = await requireTask(taskId)
  if (task.archived_at !== null) {
    throw new HttpError(400, `Restore "${task.title}" before it follows anything`)
  }
  const at = now()
  const place = await placeOf(input.place, at)
  if (input.lifetime === 'kept') {
    await roomToKeep(task.id, task.title)
  }
  const follow = await threadFollows.add(task.id, place, input.lifetime, at)
  await audit.record({
    actor: 'user',
    kind: 'task.thread_followed',
    subject_type: 'task',
    subject_id: task.id,
    summary: `Task "${task.title}" follows ${placeWords(follow)} ${LIFETIME_WORDS[input.lifetime]}`,
    detail: {
      title: task.title,
      follow_id: follow.id,
      service: follow.service,
      channel: follow.channel,
      thread: follow.thread,
      lifetime: input.lifetime,
      every: follow.every,
    },
  })
  await stopOverCap(task.id, task.title, at)
  return (
    (await listFollows(task.id)).find((row) => row.id === follow.id) ?? {
      ...follow,
      channel_name: null,
      ends_at: null,
      waiting: null,
    }
  )
}

/** Changes how long one follow lasts; the new lifetime starts now (THR-13). */
export async function setFollowLifetime(taskId: string, followId: number, lifetime: FollowLifetime) {
  refuseAgent(KEEP_WORDS)
  const task = await requireTask(taskId)
  const before = (await threadFollows.forTask(task.id)).find((row) => row.id === followId && row.stopped_at === null)
  if (before === undefined) {
    throw new HttpError(404, `${task.title} follows no thread ${String(followId)}`)
  }
  if (lifetime === 'kept' && before.lifetime !== 'kept') {
    await roomToKeep(task.id, task.title, followId)
  }
  if (before.lifetime !== lifetime) {
    await threadFollows.setLifetime(followId, lifetime, now())
    await auditLifetime(task.id, `Task "${task.title}" follows ${placeWords(before)} ${LIFETIME_WORDS[lifetime]}`, {
      title: task.title,
      follow_id: followId,
      before: before.lifetime,
      after: lifetime,
    })
  }
  const listed = (await listFollows(task.id)).find((row) => row.id === followId)
  if (listed === undefined) {
    throw new HttpError(404, `${task.title} follows no thread ${String(followId)}`)
  }
  return listed
}

/** The lifetime the agent's own follows start with. */
export async function followDefault(taskId: string): Promise<FollowDefault> {
  return { lifetime: await threadFollows.defaultLifetime((await requireTask(taskId)).id) }
}

/** Sets how long the follows the agent starts by writing last; ones it follows now keep theirs. */
export async function setFollowDefault(taskId: string, lifetime: FollowLifetime): Promise<FollowDefault> {
  refuseAgent(KEEP_WORDS)
  const task = await requireTask(taskId)
  const before = await threadFollows.defaultLifetime(task.id)
  if (before !== lifetime) {
    await threadFollows.setDefaultLifetime(task.id, lifetime)
    await auditLifetime(task.id, `Task "${task.title}" starts each follow to last ${LIFETIME_WORDS[lifetime]}`, {
      title: task.title,
      before,
      after: lifetime,
    })
  }
  return { lifetime }
}
