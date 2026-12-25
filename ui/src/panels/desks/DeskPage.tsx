import { requestCount, type DeskThread, type DeskThreadSubmission, type PendingRequests } from '@seti/shared'
import { ConciergeBell, LoaderCircle, ArrowRight, Users } from 'lucide-react'
import { useLayoutEffect, useRef } from 'react'
import { CalmPageBar, PAGE_TITLE } from '@/components/CalmPageBar'
import { Hint } from '@/components/Hint'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useRequests } from '@/hooks/useRequests'
import { agentColorAttr } from '@/lib/agent-color-sheet'
import { navigate } from '@/lib/route'
import { DeskCardView } from './DeskCardView'
import { DeskForm } from './DeskForm'
import { DeskRequests } from './DeskRequests'
import { agentWords } from './agent-mark'
import { useDeskThread } from './useDeskThread'

const timeOf = (at: string) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

const UNANSWERED = 'No answer this time'

/** The values a person sent: one alone as it is, several each with its label. */
function SentValues({ sent }: { sent: DeskThreadSubmission }) {
  const [only] = sent.values
  if (sent.values.length <= 1) {
    return <p>{only?.value ?? sent.action}</p>
  }
  return (
    <>
      {sent.values.map((entry) => (
        <p key={entry.label}>
          <span className="text-muted-foreground">{entry.label}: </span>
          {entry.value}
        </p>
      ))}
    </>
  )
}

/** What a person sent: who, which action and when, and the values, as a bubble at the right. */
function SentView({ sent }: { sent: DeskThreadSubmission }) {
  return (
    <div className="ml-auto w-fit max-w-[78%] space-y-1 max-md:max-w-[90%]">
      <p className="text-right text-meta text-muted-foreground">
        {sent.person} {'\u00b7'} {sent.action} {'\u00b7'} {timeOf(sent.created_at)}
      </p>
      <div className="space-y-1 rounded-[18px_18px_6px_18px] bg-(--agent-faint) px-4 py-2.5 text-prose leading-relaxed break-words whitespace-pre-wrap dense:text-ui">
        <SentValues sent={sent} />
      </div>
      {sent.state === 'unanswered' && <p className="text-right text-meta text-muted-foreground">{UNANSWERED}</p>}
      {sent.state === 'waiting' && <p className="text-right text-meta text-muted-foreground">Waiting its turn</p>}
    </div>
  )
}

interface Item {
  at: string
  key: string
  node: React.ReactNode
}

interface ConversationProps {
  thread: DeskThread
  requests: PendingRequests
  onSent: () => void
}

/** Cards and submissions in the order they came, oldest first, the working line, then requests. */
function Conversation({ thread, requests, onSent }: ConversationProps) {
  const live = thread.cards.findLast(
    (entry) => typeof entry.card === 'object' && entry.card !== null && 'ask' in entry.card,
  )?.id
  const items: Item[] = [
    ...thread.cards.map((entry) => ({
      at: entry.created_at,
      key: `card:${String(entry.id)}`,
      node: (
        <DeskCardView
          taskId={thread.task_id}
          agent={thread.title}
          entry={entry}
          fields={thread.fields}
          live={entry.id === live && !thread.working && !entry.answered}
          onSent={onSent}
        />
      ),
    })),
    ...thread.submissions.map((sent) => ({
      at: sent.created_at,
      key: `sent:${String(sent.id)}`,
      node: <SentView sent={sent} />,
    })),
  ].toSorted((a, b) => a.at.localeCompare(b.at))
  return (
    <div className="space-y-4">
      {thread.intro !== '' && <p className="text-center text-meta text-muted-foreground">{thread.intro}</p>}
      {items.length === 0 && (
        <p className="text-center text-ui text-muted-foreground">Nothing here yet. Pick an action below to start.</p>
      )}
      {items.map((item) => (
        <div key={item.key}>{item.node}</div>
      ))}
      {thread.working && (
        <p role="status" className="flex items-center gap-2 px-1.5 text-ui text-muted-foreground">
          <LoaderCircle className="size-3.5 text-(--agent)" aria-hidden />
          {agentWords(thread.title)} is working on it
        </p>
      )}
      <DeskRequests taskId={thread.task_id} agent={thread.title} requests={requests} />
    </div>
  )
}

/** A desk as people use it: the agent's cards and what people sent, and the form below. */
export function DeskPage({ taskId, embedded = false }: { taskId: string; embedded?: boolean }) {
  const { thread, error, reload } = useDeskThread(taskId)
  const { requests } = useRequests()
  const scroller = useRef<HTMLDivElement>(null)
  const count = thread === null ? 0 : thread.cards.length + thread.submissions.length
  const asking = requestCount(requests, taskId)
  useLayoutEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight })
  }, [count, asking, thread?.working])
  const loaded = thread !== null
  // Opening a form shrinks the conversation. Follow the bottom only if already there.
  useLayoutEffect(() => {
    const el = scroller.current
    if (el === null) {
      return
    }
    let height = el.clientHeight
    const resize = new ResizeObserver(() => {
      if (el.scrollHeight - el.scrollTop - height <= 2) {
        el.scrollTop = el.scrollHeight
      }
      height = el.clientHeight
    })
    resize.observe(el)
    return () => {
      resize.disconnect()
    }
  }, [loaded])
  const title = thread === null ? 'Desk' : agentWords(thread.title)
  return (
    <div
      {...agentColorAttr(thread?.color ?? null)}
      className="flex min-h-0 flex-1 flex-col bg-(--agent-room) [--composer-floor:var(--agent-room)]"
      style={embedded ? undefined : { height: '100%' }}
    >
      {embedded ? (
        <div className="flex shrink-0 items-center justify-center gap-2 py-1 text-meta text-muted-foreground">
          <ConciergeBell className="size-4" aria-hidden />
          Shared desk
        </div>
      ) : (
        <CalmPageBar
          title={title}
          heading={
            <span className="flex min-w-0 items-center gap-2">
              <span aria-hidden className="size-2.5 shrink-0 rounded-full bg-(--agent)" />
              <h1 className={PAGE_TITLE}>{title}</h1>
              <Badge variant="muted" className="max-md:hidden">
                <ConciergeBell />
                Desk
              </Badge>
            </span>
          }
          actions={
            <>
              <Hint text="Everyone who uses this desk sees this conversation">
                <Badge variant="outline">
                  <Users />
                  Shared
                </Badge>
              </Hint>
              <Hint text="Open this desk in the agent workspace">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    navigate('agents', taskId)
                  }}
                >
                  <ArrowRight />
                  Open agent
                </Button>
              </Hint>
            </>
          }
        />
      )}
      {thread === null ? (
        <p className="p-6 text-center text-ui text-muted-foreground">{error ?? 'Loading the desk'}</p>
      ) : (
        <>
          <div
            data-transcript-pane=""
            ref={scroller}
            className="min-h-0 flex-1 overflow-y-auto px-8 pt-5 pb-[calc(0.75rem+var(--composer-lap,0px))] max-md:px-3"
          >
            <div className="mx-auto flex min-h-full max-w-180 flex-col justify-end">
              <Conversation thread={thread} requests={requests} onSent={reload} />
            </div>
          </div>
          <DeskForm taskId={taskId} actions={thread.actions} fields={thread.fields} onSent={reload} />
        </>
      )}
    </div>
  )
}
