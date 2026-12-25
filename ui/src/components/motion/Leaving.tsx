import { Check, Send, X, type LucideIcon } from 'lucide-react'
import { useEffectEvent, useLayoutEffect, useRef, type ReactNode } from 'react'
import { prefersReducedMotion } from '@/lib/motion'
import { cn } from '@/lib/utils'
import { focusPast, foldOf, runLeave } from './leave'
import type { Outcome, Presence } from './presence'
import { usePresence } from './use-presence'

const OUTCOME: Record<Outcome, { icon: LucideIcon; label: string; tone: string }> = {
  allowed: { icon: Check, label: 'Allowed', tone: 'text-success' },
  denied: { icon: X, label: 'Denied', tone: 'text-muted-foreground' },
  sent: { icon: Send, label: 'Sent', tone: 'text-success' },
}

/** What the answer did, over the card it answered, while the card waits to leave. */
function OutcomeMark({ outcome }: { outcome: Outcome }) {
  const { icon: Icon, label, tone } = OUTCOME[outcome]
  return (
    <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
      <span
        data-outcome={outcome}
        className="flex items-center gap-1.5 rounded-full border border-border bg-background px-3 py-1 text-ui font-medium shadow-sm animate-in fade-in zoom-in-95 duration-150"
      >
        <Icon aria-hidden className={cn('size-3.5', tone)} />
        {label}
      </span>
    </span>
  )
}

interface LeavingProps {
  state: Pick<Presence<unknown>, 'leaving' | 'entering' | 'outcome'>
  /** Runs once the exit ended, to take the item off the list. */
  onLeft: () => void
  children: ReactNode
}

/**
 * One item of a list that fades in when it arrives and, once removed, stays inert where it was
 * while it shows its outcome and folds away; with reduced motion it goes at once.
 */
export function Leaving({ state, onLeft, children }: LeavingProps) {
  const ref = useRef<HTMLDivElement>(null)
  const { leaving, entering, outcome } = state
  const left = useEffectEvent(onLeft)
  const hold = outcome !== null
  useLayoutEffect(() => {
    const element = ref.current
    if (!leaving || element === null) {
      return undefined
    }
    focusPast(element)
    return runLeave(element, { reduced: prefersReducedMotion(), hold, fold: () => foldOf(element) }, left)
  }, [leaving, hold])
  return (
    <div
      ref={ref}
      data-presence=""
      data-leaving={leaving ? '' : undefined}
      inert={leaving}
      aria-hidden={leaving || undefined}
      className={cn(
        'relative flow-root',
        entering &&
          !leaving &&
          'animate-in fade-in slide-in-from-bottom-1 duration-200 ease-out motion-reduce:animate-none',
      )}
    >
      <div className={cn(hold && 'opacity-40 transition-opacity duration-150 motion-reduce:transition-none')}>
        {children}
      </div>
      {outcome !== null && <OutcomeMark outcome={outcome} />}
    </div>
  )
}

interface LeavingListProps<T> {
  items: readonly T[]
  keyOf: (item: T) => string
  /** Draws one item; `settle` records what answering it did, just before it is removed. */
  children: (item: T, settle: (outcome: Outcome) => void) => ReactNode
}

/** A list whose removed items leave smoothly, in place, instead of vanishing. */
export function LeavingList<T>({ items, keyOf, children }: LeavingListProps<T>) {
  const { entries, left, settle } = usePresence(items, keyOf)
  return entries.map((entry) => (
    <Leaving
      key={entry.key}
      state={entry}
      onLeft={() => {
        left(entry.key)
      }}
    >
      {children(entry.item, (outcome) => {
        settle(entry.key, outcome)
      })}
    </Leaving>
  ))
}
