import { ChevronUp, Forward, X, type LucideIcon } from 'lucide-react'
import { useState } from 'react'
import { Hint } from '@/components/Hint'
import { clockTime } from '@/components/account/format'
import { useValuePop } from '@/components/motion/use-value-pop'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { CHEVRON_TURN } from '@/lib/motion'
import { cn } from '@/lib/utils'

/** A quiet action beside the line, a finger tall on touch screens. */
const ACTION = 'h-8 rounded-lg text-ui text-muted-foreground pointer-coarse:min-h-11'

/** One waiting update by its transcript row. */
interface QueuedUpdate {
  id: number
  title: string
}

interface CalmQueuedProps {
  updates: readonly QueuedUpdate[]
  icon: LucideIcon
  /** The icon turns while the updates are on their way by themselves. */
  spinning: boolean
  /** When a burst pause hands the updates over by itself. */
  until: string | null
  /** When and how the updates reach the agent. */
  reason: string
  sending: boolean
  onDeliver: () => void
  /** Null when only answers to the agent's questions wait, as those always reach it. */
  onDismiss: (() => void) | null
}

/**
 * Updates the agent has not read, as one quiet line over the message box like the plan: the count
 * and the newest title, which opens every waiting update in a bounded list.
 */
export function CalmQueued({
  updates,
  icon: Icon,
  spinning,
  until,
  reason,
  sending,
  onDeliver,
  onDismiss,
}: CalmQueuedProps) {
  const [open, setOpen] = useState(false)
  const newest = updates.at(-1)
  const countRef = useValuePop<HTMLSpanElement>(updates.length)
  return (
    <div className="shrink-0 px-8 max-md:px-3.5 in-data-agent-frame:px-2">
      <div
        className="mx-auto flex w-full max-w-reading min-w-0 items-center gap-1 text-ui text-muted-foreground"
        data-testid="queued-inputs"
      >
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={`${String(updates.length)} queued: ${newest?.title ?? ''}`}
              className="focus-ring-inset flex h-8 min-w-0 flex-1 items-center gap-2.5 rounded-lg text-left pointer-coarse:min-h-11"
            >
              <Icon aria-hidden className={cn('size-3.5 shrink-0', spinning && 'motion-safe:animate-spin')} />
              <span ref={countRef} className="shrink-0 tabular-nums">
                {updates.length} queued
                {until !== null && <span className="max-sm:hidden"> until {clockTime(until)}</span>}
              </span>
              <span data-testid="queued-newest" className="min-w-0 flex-1 truncate text-foreground">
                {newest?.title}
              </span>
              <ChevronUp aria-hidden className={cn('size-3.5 shrink-0', CHEVRON_TURN, open && 'rotate-180')} />
            </button>
          </PopoverTrigger>
          <PopoverContent
            side="top"
            align="start"
            aria-label="Queued updates"
            className="max-h-[min(20rem,50dvh)] w-(--radix-popover-trigger-width) min-w-64 gap-0 overflow-y-auto rounded-panel p-1 text-ui"
          >
            <p className="px-2.5 py-1.5 text-muted-foreground">{reason}</p>
            <ol>
              {updates.map((update) => (
                <li
                  key={update.id}
                  data-testid="queued-update"
                  className="rounded-md px-2.5 py-1.5 [overflow-wrap:anywhere] text-foreground"
                >
                  {update.title}
                </li>
              ))}
            </ol>
          </PopoverContent>
        </Popover>
        <Hint text="Give the waiting updates to the agent now, without writing a message" side="top">
          <Button size="xs" variant="ghost" className={ACTION} disabled={sending} onClick={onDeliver}>
            <Forward />
            Hand over
          </Button>
        </Hint>
        {onDismiss !== null && (
          <Hint text="Dismiss these updates; the agent never gets them, but answers to its questions go" side="top">
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label="Dismiss"
              className={cn(ACTION, 'w-8 pointer-coarse:min-w-11')}
              disabled={sending}
              onClick={onDismiss}
            >
              <X />
            </Button>
          </Hint>
        )}
      </div>
    </div>
  )
}
