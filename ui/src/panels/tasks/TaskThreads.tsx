import type { ListedThread, ThreadReach } from '@seti/shared'
import { ExternalLink, MessageSquareReply, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { apiGet, apiPost, errorText } from '@/api'
import { Hint } from '@/components/Hint'
import { RepliesNeedWebhook, type ReplyWay } from '@/components/RepliesNeedWebhook'
import { Button } from '@/components/ui/button'
import { useNow } from '@/hooks/useNow'
import { useThreadReach } from '@/hooks/useThreadReach'
import { fullTime, untilLabel } from '@/lib/time'
import { toast } from '@/lib/toast'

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

const replies = (count: number) => `${String(count)} ${count === 1 ? 'reply' : 'replies'}`

/** The threads outside Seti the agent posted in and still follows, each with its end and Stop. */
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
  const live = threads.filter((thread) => Date.parse(thread.ends_at) > now)
  if (live.length === 0) {
    return <span className="text-muted-foreground">None</span>
  }
  const stop = async (thread: ListedThread) => {
    try {
      await apiPost(`/tasks/${taskId}/threads/${String(thread.id)}/stop`)
      setThreads(threads.filter((entry) => entry.id !== thread.id))
    } catch (e) {
      toast.error(errorText(e))
    }
  }
  return (
    <div className="grid gap-1">
      <ul className="grid gap-2" aria-label="Followed threads" data-testid="task-threads">
        {live.map((thread) => (
          <li key={thread.id} className="flex min-w-0 items-center gap-2">
            <MessageSquareReply className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <span className="grid min-w-0">
              <Hint text={hintOf(thread)}>
                <span className="truncate">{where(thread)}</span>
              </Hint>
              <span className="truncate text-xs text-muted-foreground">
                {replies(thread.replies)},{' '}
                <Hint text={`Ends ${fullTime(thread.ends_at)} unless a new message there renews it`}>
                  <time dateTime={thread.ends_at} className="tabular-nums">
                    ends in {untilLabel(thread.ends_at, now)}
                  </time>
                </Hint>
              </span>
              <WhatsappWayOff thread={thread} reach={reach} />
            </span>
            {thread.url !== null && (
              <a
                href={thread.url}
                target="_blank"
                rel="noreferrer"
                aria-label={`Open the thread in ${where(thread)}`}
                className="relative shrink-0 text-muted-foreground hover:text-foreground pointer-coarse:after:absolute pointer-coarse:after:-inset-3"
              >
                <ExternalLink className="size-3.5" />
              </a>
            )}
            <Hint text="Stop following: replies there no longer reach the agent">
              <Button
                size="xs"
                variant="outline"
                className="ml-auto pointer-coarse:min-h-11"
                aria-label={`Stop following ${where(thread)}`}
                onClick={() => void stop(thread)}
              >
                <X />
                Stop
              </Button>
            </Hint>
          </li>
        ))}
      </ul>
      {reach?.reading === 0 && live.some((thread) => thread.service === 'slack') && <RepliesNeedWebhook />}
    </div>
  )
}
