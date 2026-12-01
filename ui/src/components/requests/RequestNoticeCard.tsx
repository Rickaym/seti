import { REQUEST_ASK_LABELS, type RequestAsk } from '@seti/shared'
import {
  ChevronDown,
  ChevronUp,
  CircleCheck,
  FilePen,
  Hand,
  KeyRound,
  MessageCircleQuestion,
  Plug,
  TriangleAlert,
  X,
  type LucideIcon,
} from 'lucide-react'
import { useId, useState } from 'react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { useArming } from '@/hooks/useArming'
import { middleTruncate, noticeText, type NoticeItem } from '@/lib/request-notices'
import { noticeAsk, quickAnswers } from '@/lib/request-weight'
import { ageLabel } from '@/lib/time'
import { cn } from '@/lib/utils'
import { NOTICE_BUTTON, NoticeActions, type Settled } from './NoticeActions'

const ASK_ICONS: Record<RequestAsk, LucideIcon> = {
  secret: KeyRound,
  connection: Plug,
  permission: Hand,
  question: MessageCircleQuestion,
  change: FilePen,
}

interface CardProps {
  item: NoticeItem
  /** Changes each time the stack moves, which arms the answer buttons again. */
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

/** One request as a calm notification: who asks, what, when, and the buttons its weight allows. */
export function RequestNoticeCard({ item, layout, settled, onSettled, onOpen, onDismiss }: CardProps) {
  const gate = useArming(layout)
  const [expanded, setExpanded] = useState(false)
  const textId = useId()
  const ask = noticeAsk(item.notice)
  const Icon = ASK_ICONS[ask]
  const label = REQUEST_ASK_LABELS[ask]
  const full = noticeText(item.notice)
  const line = middleTruncate(full)
  const answers = quickAnswers(item.notice)
  const done = settled?.ok === true
  return (
    <section
      aria-label={`${label} from ${item.agent}`}
      aria-describedby={textId}
      data-notice-key={item.key}
      className="pointer-events-auto flex flex-col gap-1.5 border border-border bg-popover px-3 py-2 text-popover-foreground shadow-md"
    >
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Icon className="size-3.5 shrink-0" aria-hidden />
        <span className="shrink-0">{label}</span>
        <span aria-hidden>&middot;</span>
        <span className="min-w-0 truncate font-medium text-foreground">{item.agent}</span>
        <time dateTime={item.at} className="ml-auto shrink-0 tabular-nums">
          {ageLabel(item.at)}
        </time>
        <Button
          size="icon-xs"
          variant="ghost"
          className={cn('-mr-1.5', NOTICE_BUTTON)}
          aria-label={`Dismiss: ${item.agent}`}
          title="Dismiss; the request still waits"
          onClick={onDismiss}
        >
          <X />
        </Button>
      </div>
      <Hint text={<span className="break-all">{full}</span>}>
        <button
          id={textId}
          type="button"
          aria-label={`Open ${item.agent}: ${full}`}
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
      {settled !== null && <Outcome settled={settled} />}
      {!done && (
        <NoticeActions
          answers={answers}
          agent={item.agent}
          permission={item.notice.kind === 'permission' ? item.notice.request : null}
          question={item.notice.kind === 'question' ? (item.notice.questions[0] ?? null) : null}
          gate={gate}
          onOpen={onOpen}
          onSettled={onSettled}
        />
      )}
    </section>
  )
}
