import { isDirect, type TeamMember, type TeamMessage } from '@seti/shared'
import { ArrowDown, ArrowDownToLine, ArrowUp } from 'lucide-react'
import { useCallback, useLayoutEffect, useMemo, useRef } from 'react'
import { CopyButton } from '@/components/CopyButton'
import { RelativeTime } from '@/components/RelativeTime'
import { Button } from '@/components/ui/button'
import { UserWordsChip } from '@/components/user-words/UserWordsChip'
import { RETRYING_LABEL } from '@/hooks/useClientSend'
import { useFindMarks, type FindMarks } from '@/hooks/useFindMarks'
import { useTasks } from '@/hooks/useTasks'
import { agentColorAttr } from '@/lib/agent-color-sheet'
import type { PendingSend } from '@/lib/pending-sends'
import { cn } from '@/lib/utils'
import { ActiveReach } from './ActiveReach'
import { DirectMark } from './DirectMark'
import { MemberMarks } from './MemberMarks'
import { MessageText } from './MessageText'
import type { ColorOf } from './remark-mentions'
import { useTeamSends } from './team-context'

const CHIP = 'inline-flex shrink-0 items-center rounded-sm px-1.5 py-0.5 text-meta font-semibold'
const USER_CHIP = cn(CHIP, 'bg-actor-user/20 text-foreground')
/** How close to the bottom the list must be to follow new messages. */
const FOLLOW_PX = 48

interface ChipProps {
  message: TeamMessage
  handles: ReadonlyMap<string, string>
  colorOf: ColorOf
}

function AuthorChip({ message, handles, colorOf }: ChipProps) {
  if (message.author_kind === 'user') {
    return <span className={USER_CHIP}>You</span>
  }
  if (message.author_kind === 'ea') {
    return <span className={cn(CHIP, 'bg-primary/15 text-primary')}>EA</span>
  }
  if (message.author_kind === 'mod') {
    return <span className={cn(CHIP, 'bg-muted text-muted-foreground')}>{message.author_mod_id ?? 'a'} mod</span>
  }
  const id = message.author_task_id
  const handle = (id === null ? undefined : handles.get(id)) ?? message.author_handle ?? 'task'
  if (id === null) {
    return <span className={cn(CHIP, 'bg-actor-agent/20 text-muted-foreground')}>@{handle}</span>
  }
  return (
    <a
      href={`#agents/${id}`}
      {...agentColorAttr(colorOf(id))}
      className={cn(
        CHIP,
        'agent-mark relative bg-actor-agent/20 text-foreground hover:underline',
        'pointer-coarse:after:absolute pointer-coarse:after:inset-[calc(50%-22px)]',
      )}
      data-author-task={id}
    >
      @{handle}
    </a>
  )
}

/** The agent a direct message went to, by its handle now when it still has one. */
const recipientHandle = (message: TeamMessage, handles: ReadonlyMap<string, string>) =>
  `@${(message.to_task_id === null ? undefined : handles.get(message.to_task_id)) ?? message.to_handle ?? 'agent'}`

/** The message a send will become, for its text to render as the stored one will. */
const asMessage = (send: PendingSend): TeamMessage => ({
  id: 0,
  author_kind: 'user',
  author_task_id: null,
  author_handle: null,
  text: send.prompt,
  mentions: [],
  to_kind: null,
  to_task_id: null,
  to_handle: null,
  created_at: new Date(send.at).toISOString(),
})

/** A message from the reply box that has not arrived yet, faded where it will land. */
function PendingPost({ send, colorOf }: { send: PendingSend; colorOf: ColorOf }) {
  const message = useMemo(() => asMessage(send), [send])
  return (
    <li className="text-xs opacity-60" data-testid="team-message" data-author="user" data-pending-send={send.clientId}>
      <div className="mb-0.5 flex items-center gap-2">
        <span className={USER_CHIP}>You</span>
        <span className="text-meta text-muted-foreground">
          {send.state === 'retrying' ? RETRYING_LABEL : 'Sending...'}
        </span>
      </div>
      <MessageText message={message} colorOf={colorOf} />
    </li>
  )
}

interface Detached {
  hasNewer: boolean
  loadingNewer: boolean
  onLoadNewer: () => void
  onLatest: () => void
}

/** What the list follows: the newest message and unsent ones, and each ask to return there. */
interface FollowOn {
  /** The oldest shown message, which an earlier page loads above without moving the view. */
  oldest: number | undefined
  latest: number | undefined
  unsent: number
  /** Changes each time the list is asked to return to the newest messages. */
  latestRequest: number
  /** Changes each time the reply box sends a message. */
  added: number
}

/** Keeps the list at the newest message while it follows, and returns there when asked to. */
function useFollow(detached: Detached | null, { oldest, latest, unsent, latestRequest, added }: FollowOn) {
  const list = useRef<HTMLDivElement>(null)
  const following = useRef(true)
  const fromBottom = useRef<number | null>(null)

  useLayoutEffect(() => {
    const element = list.current
    if (element !== null && fromBottom.current !== null) {
      element.scrollTop = element.scrollHeight - fromBottom.current
      fromBottom.current = null
    }
  }, [oldest])

  useLayoutEffect(() => {
    const element = list.current
    if (element !== null && following.current) {
      element.scrollTop = element.scrollHeight
    }
  }, [latest, unsent])

  useLayoutEffect(() => {
    const element = list.current
    if (element !== null && (latestRequest > 0 || added > 0)) {
      following.current = true
      element.scrollTop = element.scrollHeight
    }
  }, [latestRequest, added])

  const onScroll = (element: HTMLElement) => {
    following.current = detached === null && element.scrollHeight - element.scrollTop - element.clientHeight < FOLLOW_PX
  }
  const unfollow = useCallback(() => {
    following.current = false
  }, [])
  const keepPlace = () => {
    const element = list.current
    if (element !== null) {
      fromBottom.current = element.scrollHeight - element.scrollTop
    }
  }
  return { list, onScroll, unfollow, keepPlace }
}

export function TeamMessageList({
  messages,
  members,
  hasOlder,
  loadingOlder,
  onLoadOlder,
  detached,
  latestRequest,
  find,
}: {
  messages: readonly TeamMessage[]
  members: readonly TeamMember[]
  hasOlder: boolean
  loadingOlder: boolean
  onLoadOlder: () => void
  /** Set while the list shows a window around a search hit instead of the newest messages. */
  detached: Detached | null
  latestRequest: number
  find: FindMarks | null
}) {
  const { sends, added } = useTeamSends()
  const unsent = detached === null ? sends.filter((send) => send.state !== 'failed') : []
  const follow = { oldest: messages[0]?.id, latest: messages.at(-1)?.id, unsent: unsent.length, latestRequest, added }
  const { list, onScroll, unfollow, keepPlace } = useFollow(detached, follow)
  const handles = new Map(members.map((member) => [member.task_id, member.handle]))
  const byTask = new Map(members.map((member) => [member.task_id, member]))
  const memberOf = (taskId: string | null) => (taskId === null ? undefined : byTask.get(taskId))
  const { tasks } = useTasks()
  const colors = new Map(tasks.map((task) => [task.id, task.color]))
  const colorOf: ColorOf = (taskId) => colors.get(taskId) ?? null

  useFindMarks(list, find, messages, unfollow)

  const loadOlder = () => {
    keepPlace()
    onLoadOlder()
  }

  return (
    <div
      ref={list}
      className="min-h-0 flex-1 overflow-y-auto px-3 py-2"
      role="log"
      aria-label="Group messages"
      aria-live="polite"
      onScroll={(e) => {
        onScroll(e.currentTarget)
      }}
    >
      {messages.length === 0 && unsent.length === 0 && (
        <p className="py-6 text-center text-xs text-muted-foreground">
          No messages yet. Agents check in here, and @agent reaches one directly.
        </p>
      )}
      {hasOlder && (
        <div className="mb-2 flex justify-center">
          <Button variant="outline" size="xs" disabled={loadingOlder} onClick={loadOlder}>
            <ArrowUp />
            {loadingOlder ? 'Loading...' : 'Load earlier'}
          </Button>
        </div>
      )}
      <ul className="space-y-2.5">
        {messages.map((message) => (
          <li
            key={message.id}
            className="text-xs"
            data-testid="team-message"
            data-author={message.author_kind}
            data-message-id={message.id}
            data-direct={isDirect(message) || undefined}
          >
            <div className="mb-0.5 flex items-center gap-2">
              <AuthorChip message={message} handles={handles} colorOf={colorOf} />
              {message.author_kind === 'task' && <MemberMarks member={memberOf(message.author_task_id)} />}
              {isDirect(message) && <DirectMark message={message} handles={handles} />}
              {message.receipt !== undefined && (
                <UserWordsChip
                  messageId={message.id}
                  known={{ receipt: message.receipt, citedAt: message.created_at, lapsed: message.receipt.lapsed }}
                  to={recipientHandle(message, handles)}
                />
              )}
              <RelativeTime iso={message.created_at} className="text-meta text-muted-foreground" />
              <CopyButton text={message.text} label="Copy reply" className="ml-auto pointer-fine:hidden" />
            </div>
            <MessageText message={message} colorOf={colorOf} />
            <ActiveReach message={message} memberOf={memberOf} />
          </li>
        ))}
        {unsent.map((send) => (
          <PendingPost key={send.clientId} send={send} colorOf={colorOf} />
        ))}
      </ul>
      {detached?.hasNewer === true && (
        <div className="mt-2 flex justify-center">
          <Button variant="outline" size="xs" disabled={detached.loadingNewer} onClick={detached.onLoadNewer}>
            <ArrowDown />
            {detached.loadingNewer ? 'Loading...' : 'Load later'}
          </Button>
        </div>
      )}
      {detached !== null && (
        <div className="sticky bottom-0 flex justify-center pt-2">
          <Button size="xs" className="shadow-md" data-testid="team-back-to-latest" onClick={detached.onLatest}>
            <ArrowDownToLine />
            Back to latest
          </Button>
        </div>
      )}
    </div>
  )
}
