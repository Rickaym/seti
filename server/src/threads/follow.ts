import type { FollowedThread, RuntimeEvent } from '@seti/shared'
import { audit } from '../audit.js'
import { now, tasks } from '../db.js'
import { messagingService, type MessagingService } from '../mcp-identity.js'
import { messagingAdapters } from '../messaging/registry.js'
import { threadFollows, type SentMessage } from '../store/threads.js'
import { GMAIL_SENDS } from './gmail-send.js'
import { adapterSendReader, createMcpSendWatcher } from './mcp-sends.js'
import { CLIENT_SEND, createSlackSendWatcher } from './slack-send.js'

/** How many threads one agent follows at once; a new one stops the least recent, kept ones last. */
export const THREAD_CAP = 50

const watchSlackSends = createSlackSendWatcher()
/** Services whose sends Seti follows once the call's server proves to be that service's. */
const MCP_SENDS: readonly { service: MessagingService; watch: ReturnType<typeof createMcpSendWatcher> }[] = [
  ...messagingAdapters().map((adapter) => ({
    service: adapter.service,
    watch: createMcpSendWatcher(adapterSendReader(adapter)),
  })),
  { service: 'gmail', watch: createMcpSendWatcher(GMAIL_SENDS) },
]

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

/** The adapters' and Gmail's sends in these events whose server proves to be that service's. */
async function mcpSends(taskId: string, events: readonly RuntimeEvent[], identify: Identify): Promise<SentMessage[]> {
  const sent: SentMessage[] = []
  for (const { service, watch } of MCP_SENDS) {
    for (const send of watch(taskId, events)) {
      if ((await identify(send.server)) === service) {
        sent.push(send.sent)
      }
    }
  }
  return sent
}

/** Follows the thread of every Slack, WhatsApp and Gmail message the agent sent in these events. */
export async function followSentThreads(
  taskId: string,
  events: readonly RuntimeEvent[],
  identify: Identify = messagingService,
): Promise<void> {
  const sent = [
    ...watchSlackSends(taskId, events, await markedClients(events, identify)),
    ...(await mcpSends(taskId, events, identify)),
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
  await stopOverCap(taskId, title, at)
}

/** Stops the agent's follows beyond the cap, kept ones last, and audits each stop. */
export async function stopOverCap(taskId: string, title: string, at: string): Promise<void> {
  for (const stopped of await threadFollows.stopOverCap(taskId, THREAD_CAP, at)) {
    await auditCapStop(taskId, title, stopped)
  }
}
