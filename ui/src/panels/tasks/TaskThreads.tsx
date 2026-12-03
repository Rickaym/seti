import type { FollowDefault, FollowLifetime, ListedThread, ThreadReach } from '@seti/shared'
import { ExternalLink, Hourglass, MessageSquareReply, Timer, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { apiGet, apiPost, apiPut, errorText } from '@/api'
import { Hint } from '@/components/Hint'
import { RepliesNeedWebhook, type ReplyWay } from '@/components/RepliesNeedWebhook'
import { Button } from '@/components/ui/button'
import { useNow } from '@/hooks/useNow'
import { useThreadReach } from '@/hooks/useThreadReach'
import { toast } from '@/lib/toast'
import { AddFollow } from '@/panels/tasks/AddFollow'
import { LifetimeChoice, RowLifetime } from '@/panels/tasks/FollowLifetime'

const WHATSAPP_PERSON = /^(\d+)@/

/** Where a follow is: a Slack channel by name, or a WhatsApp chat by number. */
function where(thread: ListedThread): string {
  if (thread.service === 'gmail') {
    return 'Gmail thread'
  }
  if (thread.service === 'whatsapp') {
    const person = WHATSAPP_PERSON.exec(thread.channel)?.[1]
    return thread.channel.endsWith('@g.us') || person === undefined ? 'WhatsApp group' : `WhatsApp +${person}`
  }
  return thread.channel_name === null ? `channel ${thread.channel}` : `#${thread.channel_name}`
}

const hintOf = (thread: ListedThread) => {
  if (thread.service === 'whatsapp') {
    return `The chat ${thread.channel}`
  }
  if (thread.service === 'gmail') {
    return `The thread ${thread.thread}`
  }
  return thread.channel_name === null ? 'Seti has not seen this channel name yet' : thread.channel
}

/** The switch a followed WhatsApp chat needs that no webhook has on; null when one has it on. */
function whatsappWayOff(chat: string, reach: ThreadReach | null): ReplyWay | null {
  if (reach === null) {
    return null
  }
  if (chat.endsWith('@g.us')) {
    return reach.groups === 0 ? 'groups' : null
  }
  return reach.chats === 0 ? 'chats' : null
}

/** On a followed WhatsApp chat, the switch its replies need while no webhook has it on. */
function WhatsappWayOff({ thread, reach }: { thread: ListedThread; reach: ThreadReach | null }) {
  const way = thread.service === 'whatsapp' ? whatsappWayOff(thread.channel, reach) : null
  return way === null ? null : <RepliesNeedWebhook way={way} />
}

const TICK_MS = 60_000

const SAMPLED =
  'At most 10 messages an hour reach the agent; later ones that hour are recorded, not sent, so a busy chat is sampled'

const count = (thread: ListedThread) => {
  const n = thread.replies
  if (thread.every) {
    return `${String(n)} ${n === 1 ? 'message' : 'messages'}`
  }
  return `${String(n)} ${n === 1 ? 'reply' : 'replies'}`
}

/** One followed place with its count, how long it lasts, why nothing arrives when so, and Stop. */
function ThreadRow({
  thread,
  now,
  reach,
  waiting,
  onLifetime,
  onStop,
}: {
  thread: ListedThread
  now: number
  reach: ThreadReach | null
  /** The reason no message reaches it, unless the list says so for every Slack thread already. */
  waiting: string | null
  onLifetime: (lifetime: FollowLifetime) => void
  onStop: () => void
}) {
  const place = where(thread)
  return (
    <li className="flex min-w-0 items-center gap-2">
      <MessageSquareReply className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      <span className="grid min-w-0">
        <Hint text={hintOf(thread)}>
          <span className="truncate">{place}</span>
        </Hint>
        <span className="flex min-w-0 flex-wrap items-center gap-x-1 text-xs text-muted-foreground">
          {thread.every ? (
            <Hint text={SAMPLED}>
              <span data-testid="thread-sampled">{count(thread)} (10 an hour at most),</span>
            </Hint>
          ) : (
            <span>{count(thread)},</span>
          )}
          <RowLifetime thread={thread} where={place} now={now} onChange={onLifetime} />
          {waiting !== null && thread.service !== 'whatsapp' && (
            <Hint text={waiting}>
              <span className="inline-flex items-center gap-0.5" data-testid="thread-waiting">
                <Hourglass className="size-3" aria-hidden />
                waiting
              </span>
            </Hint>
          )}
        </span>
        <WhatsappWayOff thread={thread} reach={reach} />
      </span>
      {thread.url !== null && (
        <a
          href={thread.url}
          target="_blank"
          rel="noreferrer"
          aria-label={`Open the thread in ${place}`}
          className="relative shrink-0 text-muted-foreground hover:text-foreground pointer-coarse:after:absolute pointer-coarse:after:-inset-3"
        >
          <ExternalLink className="size-3.5" />
        </a>
      )}
      <Hint text="Stop following: messages there no longer reach the agent">
        <Button
          size="xs"
          variant="outline"
          className="ml-auto pointer-coarse:min-h-11"
          aria-label={`Stop following ${place}`}
          onClick={onStop}
        >
          <X />
          Stop
        </Button>
      </Hint>
    </li>
  )
}

/** How long the threads and chats the agent writes in stay followed, for new follows. */
function OwnFollows({ taskId }: { taskId: string }) {
  const [lifetime, setLifetime] = useState<FollowLifetime | null>(null)
  useEffect(() => {
    let current = true
    apiGet<FollowDefault>(`/tasks/${taskId}/threads/lifetime`)
      .then((found) => {
        if (current) {
          setLifetime(found.lifetime)
        }
      })
      .catch((e: unknown) => toast.error(errorText(e)))
    return () => {
      current = false
    }
  }, [taskId])
  if (lifetime === null) {
    return null
  }
  const change = async (next: FollowLifetime) => {
    try {
      setLifetime((await apiPut<FollowDefault>(`/tasks/${taskId}/threads/lifetime`, { lifetime: next })).lifetime)
    } catch (e) {
      toast.error(errorText(e))
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Hint text="How long a thread or chat this agent writes in stays followed; ones it follows now keep theirs">
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Timer className="size-3.5" aria-hidden />
          Own follows
        </span>
      </Hint>
      <LifetimeChoice value={lifetime} label="Own follows last" onChange={(next) => void change(next)} />
    </div>
  )
}

/** The chats and threads outside Seti the agent follows, each with its lifetime and Stop. */
export function TaskThreads({ taskId }: { taskId: string }) {
  const [threads, setThreads] = useState<ListedThread[] | null>(null)
  const reach = useThreadReach()
  const now = useNow(true, TICK_MS)

  useEffect(() => {
    let current = true
    apiGet<ListedThread[]>(`/tasks/${taskId}/threads`)
      .then((found) => {
        if (current) {
          setThreads(found.filter((thread) => thread.stopped_at === null))
        }
      })
      .catch((e: unknown) => toast.error(errorText(e)))
    return () => {
      current = false
    }
  }, [taskId])

  if (threads === null) {
    return <span className="text-muted-foreground">Loading...</span>
  }
  const live = threads.filter((thread) => thread.ends_at === null || Date.parse(thread.ends_at) > now)
  const replace = (changed: ListedThread) => {
    setThreads([changed, ...threads.filter((entry) => entry.id !== changed.id)])
  }
  const stop = async (thread: ListedThread) => {
    try {
      await apiPost(`/tasks/${taskId}/threads/${String(thread.id)}/stop`)
      setThreads(threads.filter((entry) => entry.id !== thread.id))
    } catch (e) {
      toast.error(errorText(e))
    }
  }
  const relive = async (thread: ListedThread, lifetime: FollowLifetime) => {
    try {
      const path = `/tasks/${taskId}/threads/${String(thread.id)}/lifetime`
      const changed = await apiPut<ListedThread>(path, { lifetime })
      setThreads(threads.map((entry) => (entry.id === changed.id ? changed : entry)))
    } catch (e) {
      toast.error(errorText(e))
    }
  }
  const noWebhook = reach?.reading === 0 && live.some((thread) => thread.service === 'slack')
  return (
    <div className="grid gap-2">
      <OwnFollows taskId={taskId} />
      {live.length === 0 ? (
        <span className="text-muted-foreground">None</span>
      ) : (
        <ul className="grid gap-2" aria-label="Followed threads" data-testid="task-threads">
          {live.map((thread) => (
            <ThreadRow
              key={thread.id}
              thread={thread}
              now={now}
              reach={reach}
              waiting={noWebhook && thread.service === 'slack' ? null : thread.waiting}
              onLifetime={(lifetime) => void relive(thread, lifetime)}
              onStop={() => void stop(thread)}
            />
          ))}
        </ul>
      )}
      {noWebhook && <RepliesNeedWebhook />}
      <AddFollow taskId={taskId} onAdded={replace} />
    </div>
  )
}
