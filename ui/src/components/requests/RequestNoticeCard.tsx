import {
  mcpCallDetails,
  plainLine,
  REQUEST_ASK_LABELS,
  type PermissionRequest,
  type RequestAsk,
  type RequestPlain,
} from '@seti/shared'
import {
  ChevronDown,
  ChevronUp,
  CircleCheck,
  FilePen,
  Hand,
  KeyRound,
  MessageCircleQuestion,
  Plug,
  Share2,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react'
import { useId, useState } from 'react'
import { Hint } from '@/components/Hint'
import { NoticeCard } from '@/components/notices/NoticeCard'
import { Button } from '@/components/ui/button'
import { useArming } from '@/hooks/useArming'
import { messageClamps } from '@/lib/plain-message'
import { middleTruncate, noticeText, type NoticeItem } from '@/lib/request-notices'
import { noticeAsk, quickAnswers } from '@/lib/request-weight'
import { cn } from '@/lib/utils'
import { NoticeActions } from './NoticeActions'
import { PlainMessage, PlainWords } from './PlainWords'
import type { Settled } from './use-answer'

export const ASK_ICONS: Record<RequestAsk, LucideIcon> = {
  secret: KeyRound,
  connection: Plug,
  permission: Hand,
  question: MessageCircleQuestion,
  change: FilePen,
  share: Share2,
}

interface CardProps {
  item: NoticeItem
  /** Changes each time the stack moves, which arms the answer buttons again, as new buttons do. */
  layout: number
  /** How an answer from this notification ended; null while none was sent. */
  settled: Settled | null
  onSettled: (settled: Settled) => void
  onOpen: () => void
  onDismiss: () => void
}

function Outcome({ settled }: { settled: Settled }) {
  const Icon = settled.ok ? CircleCheck : TriangleAlert
  return (
    <p
      role={settled.ok ? 'status' : 'alert'}
      className={cn('flex items-start gap-1.5 text-xs', settled.ok ? 'text-muted-foreground' : 'text-destructive')}
    >
      <Icon className="mt-px size-3.5 shrink-0" aria-hidden />
      <span className="min-w-0 break-words">{settled.ok ? settled.text : `Not sent: ${settled.text}`}</span>
    </p>
  )
}

interface TextProps {
  id: string
  agent: string
  /** The request as written: the tool and its command. */
  full: string
  onOpen: () => void
}

/** The request as written, cut to two lines with More to show all of it. */
function WrittenText({ id, agent, full, onOpen }: TextProps) {
  const [expanded, setExpanded] = useState(false)
  const line = middleTruncate(full)
  return (
    <>
      <Hint text={<span className="break-all">{full}</span>}>
        <button
          id={id}
          type="button"
          aria-label={`Open ${agent}: ${full}`}
          className={cn(
            'text-left text-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring',
            expanded ? 'break-all whitespace-pre-wrap' : 'line-clamp-2 break-all',
          )}
          onClick={onOpen}
        >
          {expanded ? full : line}
        </button>
      </Hint>
      {line !== full && (
        <Button
          size="xs"
          variant="ghost"
          className="-ml-2 w-fit text-muted-foreground"
          aria-expanded={expanded}
          onClick={() => {
            setExpanded((was) => !was)
          }}
        >
          {expanded ? <ChevronUp /> : <ChevronDown />}
          {expanded ? 'Less' : 'More'}
        </Button>
      )}
    </>
  )
}

/** The request in Seti's plain words, with the call as written under Command or Details. */
function PlainText({ id, agent, full, onOpen, plain, raw, onRead }: TextProps & PlainProps) {
  const [shown, setShown] = useState(false)
  const said = plain.actions.map(plainLine).join('; ')
  return (
    <>
      <button
        id={id}
        type="button"
        aria-label={`Open ${agent}: ${said}`}
        className="text-left text-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
        onClick={onOpen}
      >
        <PlainWords plain={plain} bare />
      </button>
      {plain.message !== null && <PlainMessage text={plain.message} clamp onRead={onRead} />}
      <Button
        size="xs"
        variant="ghost"
        className="-ml-2 w-fit text-muted-foreground"
        aria-expanded={shown}
        title={raw.hint}
        onClick={() => {
          setShown((was) => !was)
        }}
      >
        {shown ? <ChevronUp /> : <ChevronDown />}
        {raw.label}
      </Button>
      {shown && (
        <code className="max-h-48 overflow-auto bg-muted px-1.5 py-1 font-mono text-2xs break-all whitespace-pre-wrap">
          {raw.text ?? full}
        </code>
      )}
    </>
  )
}

interface PlainProps {
  plain: RequestPlain
  raw: Raw
  /** Called once the user opened a message the notification cut short. */
  onRead: () => void
}

/** What the Command or Details toggle reveals: a shell line as written, or a tool and its input. */
interface Raw {
  label: string
  hint: string
  text: string | null
}

function rawOf(request: PermissionRequest): Raw {
  const details = mcpCallDetails(request.tool_name, request.input)
  if (details !== null) {
    return { label: 'Details', hint: 'The server, the tool and its arguments as the agent sent them', text: details }
  }
  return { label: 'Command', hint: 'The command as the agent wrote it', text: null }
}

/** One request as a calm notification: who asks, what, when, and the buttons its weight allows. */
export function RequestNoticeCard({ item, layout, settled, onSettled, onOpen, onDismiss }: CardProps) {
  const answers = quickAnswers(item.notice)
  const gate = useArming(`${String(layout)}:${answers.weight}`)
  const textId = useId()
  const ask = noticeAsk(item.notice)
  const label = REQUEST_ASK_LABELS[ask]
  const full = noticeText(item.notice)
  const plain = item.notice.kind === 'permission' ? item.notice.request.plain : null
  const done = settled?.ok === true
  const [read, setRead] = useState(false)
  const message = plain?.message ?? null
  const unread = message !== null && !read && messageClamps(message)
  const text = { id: textId, agent: item.agent, full, onOpen }
  return (
    <NoticeCard
      kind="request"
      head={{ icon: ASK_ICONS[ask], label, tone: 'info', source: item.agent, at: item.at, count: 1 }}
      noticeKey={item.key}
      describedBy={textId}
      dismissHint="Dismiss; the request still waits"
      onDismiss={onDismiss}
    >
      {plain === null || item.notice.kind !== 'permission' ? (
        <WrittenText {...text} />
      ) : (
        <PlainText
          {...text}
          plain={plain}
          raw={rawOf(item.notice.request)}
          onRead={() => {
            setRead(true)
          }}
        />
      )}
      {settled !== null && <Outcome settled={settled} />}
      {!done && (
        <NoticeActions
          answers={answers}
          unread={unread}
          agent={item.agent}
          permission={item.notice.kind === 'permission' ? item.notice.request : null}
          question={item.notice.kind === 'question' ? (item.notice.questions[0] ?? null) : null}
          gate={gate}
          onOpen={onOpen}
          onSettled={onSettled}
        />
      )}
    </NoticeCard>
  )
}
