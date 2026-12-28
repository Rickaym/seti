import type { AuditedCall, AuditedState, RequestPlain } from '@seti/shared'
import {
  Check,
  CircleCheck,
  CircleHelp,
  CircleSlash,
  CircleX,
  ExternalLink,
  LoaderCircle,
  MessageCircleQuestion,
  MessageSquare,
  type LucideIcon,
} from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Hint } from '@/components/Hint'
import { RelativeTime } from '@/components/RelativeTime'
import { seedFind } from '@/components/find/find-seed'
import { Reveal } from '@/components/motion/Reveal'
import { PlainWords } from '@/components/requests/PlainWords'
import { Button } from '@/components/ui/button'
import { askNextTime, markSeen } from '@/hooks/useAuditedCalls'
import { attempt } from '@/lib/attempt'
import { navigate } from '@/lib/route'
import { fullTime } from '@/lib/time'
import { cn } from '@/lib/utils'
import { didWords, endWords, ruleOwner } from '@/panels/audit/audited-words'
import { RequestPrs } from '@/panels/tasks/RequestPrs'

const ICONS: Record<AuditedState, { icon: LucideIcon; className?: string }> = {
  running: { icon: LoaderCircle },
  done: { icon: CircleCheck, className: 'text-success' },
  failed: { icon: CircleX, className: 'text-destructive' },
  stopped: { icon: CircleSlash },
  unknown: { icon: CircleHelp },
}

const FIND_CHARS = 40

/** The start of the call for find, cut between words since find matches several words whole. */
function findWords({ summary, tool_name: tool }: AuditedCall): string {
  const start = summary.length > FIND_CHARS ? summary.slice(0, FIND_CHARS).replace(/\s\S*$/u, '') : summary
  return start.trim() === '' ? tool : start.trim()
}

/** Opens the agent's chat at the call, with find on it where Seti knows its message. */
function openCall(call: AuditedCall, taskId: string): void {
  if (call.message_id !== null) {
    seedFind(`/tasks/${taskId}/search`, findWords(call), call.message_id, true)
  }
  navigate('agents', taskId)
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 gap-2">
      <dt className="w-14 shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 flex-1 break-words">{children}</dd>
    </div>
  )
}

const ACTION = 'pointer-coarse:h-11 pointer-coarse:px-3'

function Actions({ call }: { call: AuditedCall }) {
  const { task_id: taskId } = call
  return (
    <div className="flex flex-wrap gap-2">
      {call.seen_at === null && (
        <Hint text="Clear it from To review; it stays saved">
          <Button
            variant="outline"
            size="sm"
            className={ACTION}
            onClick={() => void attempt(async () => markSeen({ ids: [call.id] }))}
          >
            <Check />
            Seen
          </Button>
        </Hint>
      )}
      {call.rule_now === 'audit' && (
        <Hint text={`Turn the rule ${call.rule} for ${ruleOwner(call)} back into Ask`}>
          <Button
            variant="outline"
            size="sm"
            className={ACTION}
            onClick={() => void attempt(async () => askNextTime(call.id), `${call.rule} asks from now on`)}
          >
            <MessageCircleQuestion />
            Ask next time
          </Button>
        </Hint>
      )}
      {taskId !== null && (
        <Hint text={`Open ${call.task_title} where it made this call`}>
          <Button
            variant="outline"
            size="sm"
            className={ACTION}
            onClick={() => {
              openCall(call, taskId)
            }}
          >
            <MessageSquare />
            Open chat
          </Button>
        </Hint>
      )}
    </div>
  )
}

/** Whether the call sends a message or an email, whose words the row leaves out. */
const sendsWords = (plain: RequestPlain) => plain.message !== null || plain.email !== null

function Detail({ call }: { call: AuditedCall }) {
  const now = call.rule_now === 'audit' ? '' : ` (now ${call.rule_now ?? 'removed'})`
  return (
    <div className="mb-2 space-y-3 rounded-lg bg-muted/40 px-3 py-2.5 text-sm">
      {call.plain !== null && sendsWords(call.plain) && <PlainWords plain={call.plain} />}
      {call.prs.length > 1 && <RequestPrs prs={call.prs} facts={undefined} />}
      <dl className="space-y-1 text-xs">
        <Fact label="Agent">{call.task_title}</Fact>
        <Fact label="Ended">{endWords(call)}</Fact>
        <Fact label="Rule">
          <code className="font-mono break-all">{call.rule}</code> for {ruleOwner(call)}
          {now}
        </Fact>
        <Fact label="Ran">{fullTime(call.created_at)}</Fact>
      </dl>
      <pre
        aria-label="Call as sent"
        className="max-h-60 overflow-auto rounded-md border border-border bg-background px-2.5 py-2 font-mono text-xs break-words whitespace-pre-wrap"
      >
        {call.input}
      </pre>
      <Actions call={call} />
    </div>
  )
}

/** One call an Audit rule let run; a tap opens what it did, the rule and its actions. */
export function AuditedRow({ call }: { call: AuditedCall }) {
  const [open, setOpen] = useState(false)
  const { icon: Icon, className } = ICONS[call.state]
  const did = didWords(call)
  const [pr] = call.prs
  return (
    <div data-audited-id={call.id} className={cn(call.seen_at !== null && 'text-muted-foreground')}>
      <div className="flex min-w-0 items-center gap-1">
        <button
          type="button"
          aria-expanded={open}
          aria-label={`${did}, ${call.task_title}, ${endWords(call)}`}
          className="focus-ring flex min-h-11 min-w-0 flex-1 items-center gap-2.5 rounded-lg px-1 py-1.5 text-left text-sm hover:bg-accent"
          onClick={() => {
            setOpen((was) => !was)
          }}
        >
          <Icon aria-hidden className={cn('size-4 shrink-0 text-muted-foreground', className)} />
          <span className="min-w-0 flex-1">
            <span className={cn('block break-words', !open && 'line-clamp-2 sm:line-clamp-1')}>{did}</span>
            <span className="flex min-w-0 flex-wrap gap-x-2 text-xs text-muted-foreground">
              <span className="max-w-full truncate">{call.task_title}</span>
              <span className="max-w-full truncate">{endWords(call)}</span>
              <RelativeTime iso={call.created_at} />
            </span>
          </span>
        </button>
        {pr !== undefined && (
          <Hint text={`Open ${pr.repo}#${String(pr.number)} on GitHub`}>
            <Button asChild variant="ghost" size="icon-sm" className="shrink-0 pointer-coarse:size-11">
              <a
                href={pr.url}
                target="_blank"
                rel="noreferrer"
                aria-label={`Open ${pr.repo}#${String(pr.number)} on GitHub`}
              >
                <ExternalLink />
              </a>
            </Button>
          </Hint>
        )}
        {call.seen_at === null && (
          <Hint text="Seen: clear this row; it stays saved">
            <Button
              variant="ghost"
              size="icon-sm"
              className="shrink-0 pointer-coarse:size-11"
              aria-label={`Mark seen: ${did}`}
              onClick={() => void attempt(async () => markSeen({ ids: [call.id] }))}
            >
              <Check />
            </Button>
          </Hint>
        )}
      </div>
      <Reveal open={open}>
        <Detail call={call} />
      </Reveal>
    </div>
  )
}
