import type { FollowedThread, RuntimeEvent } from '@seti/shared'
import { audit } from '../audit.js'
import { now, tasks } from '../db.js'
import { messagingService, type MessagingService } from '../mcp-identity.js'
import { threadFollows, type SentMessage } from '../store/threads.js'
import { CLIENT_SEND, createSlackSendWatcher } from './slack-send.js'
import { createWhatsappSendWatcher } from './whatsapp-send.js'

/** How many threads one agent follows at once; a new one stops the least recently active. */
export const THREAD_CAP = 50

const watchSlackSends = createSlackSendWatcher()
const watchWhatsappSends = createWhatsappSendWatcher()

/** Where a thread is, as the audit log names it, such as `slack C123 thread 1700000000.000100`. */
const threadPlace = (follow: FollowedThread) =>
  follow.thread === follow.channel
    ? `${follow.service} chat ${follow.channel}`
    : `${follow.service} ${follow.channel} thread ${follow.thread}`

const ids = (follow: FollowedThread) => ({
  follow_id: follow.id,
  service: follow.service,
  channel: follow.channel,
  thread: follow.thread,
})

async function auditFollow(taskId: string, title: string, follow: FollowedThread): Promise<void> {
  await audit.record({
    actor: 'system',
    kind: 'task.thread_followed',
    subject_type: 'task',
    subject_id: taskId,
    summary: `Task "${title}" follows ${threadPlace(follow)} it posted in`,
    detail: { title, ...ids(follow) },
  })
}

async function auditCapStop(taskId: string, title: string, follow: FollowedThread): Promise<void> {
  await audit.record({
    actor: 'system',
    kind: 'task.thread_stopped',
    subject_type: 'task',
    subject_id: taskId,
    summary: `Task "${title}" stopped following ${threadPlace(follow)}: over ${String(THREAD_CAP)} threads`,
    detail: { title, ...ids(follow), reason: 'cap' },
  })
}

type Identify = (server: string) => Promise<MessagingService | null>

/** The servers of the client sends these events start that the user marked as their Slack. */
async function markedClients(events: readonly RuntimeEvent[], identify: Identify): Promise<Set<string>> {
  const servers = new Set(
    events.flatMap((event) =>
      event.type === 'tool.started' && event.call.mcp?.tool === CLIENT_SEND ? [event.call.mcp.server] : [],
    ),
  )
  const marked = new Set<string>()
  for (const server of servers) {
    if ((await identify(server)) === 'slack-client') {
      marked.add(server)
    }
  }
  return marked
}

/** The WhatsApp sends in these events whose server proves to be the user's WhatsApp bridge. */
async function whatsappSends(
  taskId: string,
  events: readonly RuntimeEvent[],
  identify: Identify,
): Promise<SentMessage[]> {
  const sent: SentMessage[] = []
  for (const send of watchWhatsappSends(taskId, events)) {
    if ((await identify(send.server)) === 'whatsapp') {
      sent.push(send.sent)
    }
  }
  return sent
}

/** Follows the thread of every Slack message and the WhatsApp chat of every send in these events. */
export async function followSentThreads(
  taskId: string,
  events: readonly RuntimeEvent[],
  identify: Identify = messagingService,
): Promise<void> {
  const sent = [
    ...watchSlackSends(taskId, events, await markedClients(events, identify)),
    ...(await whatsappSends(taskId, events, identify)),
  ]
  if (sent.length === 0) {
    return
  }
  const title = (await tasks.get(taskId))?.title ?? taskId
  const at = now()
  for (const message of sent) {
    const { follow, started } = await threadFollows.recordSend(taskId, message, at)
    if (started) {
      await auditFollow(taskId, title, follow)
    }
  }
  for (const stopped of await threadFollows.stopOverCap(taskId, THREAD_CAP, at)) {
    await auditCapStop(taskId, title, stopped)
  }
}
