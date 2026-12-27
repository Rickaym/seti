import type { AckOutcome, RequestAck } from '@seti/shared'
import {
  Archive,
  ArrowUpRight,
  Ban,
  Check,
  CheckCheck,
  MessageSquareReply,
  RotateCcw,
  ShieldCheck,
  TimerOff,
} from 'lucide-react'
import { useState, type ComponentType, type ReactNode } from 'react'
import { errorText } from '@/api'
import { Hint } from '@/components/Hint'
import { RelativeTime } from '@/components/RelativeTime'
import { Reveal } from '@/components/motion/Reveal'
import { Button } from '@/components/ui/button'
import { acknowledge, retry } from '@/hooks/useRequestAcks'
import { navigate } from '@/lib/route'
import { fullTime } from '@/lib/time'
import { toast } from '@/lib/toast'
import { ackSentence } from '@/panels/requests/ack-words'

const ICONS: Record<AckOutcome, ComponentType<{ className?: string }>> = {
  denied: Ban,
  answered: MessageSquareReply,
  shelved: Archive,
  expired: TimerOff,
  allowed: ShieldCheck,
}

/** Runs one action of a row; a failure stays until dismissed. */
async function attempt(action: () => Promise<unknown>, done: string): Promise<void> {
  try {
    await action()
    toast.success(done)
  } catch (e) {
    toast.error(errorText(e))
  }
}

function Action({
  hint,
  icon: Icon,
  label,
  onClick,
}: {
  hint: string
  icon: ComponentType
  label: string
  onClick: () => void
}) {
  return (
    <Hint text={hint}>
      <Button variant="outline" size="sm" onClick={onClick}>
        <Icon />
        {label}
      </Button>
    </Hint>
  )
}

function Detail({ ack }: { ack: RequestAck }): ReactNode {
  const allowed = ack.outcome === 'allowed'
  return (
    <div className="space-y-2 rounded-lg bg-muted/40 px-3 py-2 text-sm">
      <p className="break-words">{ack.what}</p>
      <p className="text-xs text-muted-foreground">
        {ackSentence(ack)}; first {fullTime(ack.first_at)}.{' '}
        {allowed ? 'Flow allowed it without you; no rule was added.' : 'Nothing was allowed.'}
      </p>
      <div className="flex flex-wrap gap-2">
        {!allowed && (
          <Action
            hint="Tell the agent you are back and it may ask again"
            icon={RotateCcw}
            label="Retry"
            onClick={() => void attempt(async () => retry(ack.id), `Told ${ack.task_title} it may ask again`)}
          />
        )}
        <Action
          hint="Clear this row; it stays in the audit log"
          icon={Check}
          label="Acknowledge"
          onClick={() => void attempt(async () => acknowledge({ ids: [ack.id] }), 'Acknowledged')}
        />
        <Action
          hint={`Acknowledge every row of ${ack.task_title}`}
          icon={CheckCheck}
          label="This agent"
          onClick={() => void attempt(async () => acknowledge({ task_id: ack.task_id }), 'Acknowledged')}
        />
        <Action
          hint={`Open ${ack.task_title}`}
          icon={ArrowUpRight}
          label="Open"
          onClick={() => {
            navigate('agents', ack.task_id)
          }}
        />
      </div>
    </div>
  )
}

/** One request Seti answered for the user, on one line; a tap opens its detail and actions. */
export function AckRow({ ack }: { ack: RequestAck }) {
  const [open, setOpen] = useState(false)
  const Icon = ICONS[ack.outcome]
  return (
    <div data-ack-id={ack.id}>
      <div className="flex min-w-0 items-center">
        <Hint slow text={ack.what}>
          <button
            type="button"
            aria-expanded={open}
            aria-label={`${ackSentence(ack)}: ${ack.what}, ${ack.task_title}`}
            className="focus-ring flex min-h-8 min-w-0 flex-1 items-center text-left text-sm hover:bg-accent pointer-coarse:min-h-11 gap-2.5 rounded-lg px-1"
            onClick={() => {
              setOpen((was) => !was)
            }}
          >
            <Icon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="max-w-[30%] shrink-0 truncate text-muted-foreground">{ack.task_title}</span>
            <span className="min-w-0 flex-1 truncate">{ack.what}</span>
            {ack.count > 1 && <span className="shrink-0 text-xs text-muted-foreground tabular-nums">x{ack.count}</span>}
            <RelativeTime iso={ack.last_at} className="shrink-0 text-xs text-muted-foreground" />
          </button>
        </Hint>
        <Hint text="Acknowledge: clear this row; it allows nothing">
          <Button
            variant="ghost"
            size="icon-sm"
            className="shrink-0"
            aria-label={`Acknowledge ${ack.what}`}
            onClick={() => void attempt(async () => acknowledge({ ids: [ack.id] }), 'Acknowledged')}
          >
            <Check />
          </Button>
        </Hint>
      </div>
      <Reveal open={open}>
        <Detail ack={ack} />
      </Reveal>
    </div>
  )
}
