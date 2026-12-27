import { Check, Send, X, type LucideIcon } from 'lucide-react'
import { useEffectEvent, useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react'
import { ARRIVE_MOTION, POP_IN, prefersReducedMotion, QUICK_TIMING } from '@/lib/motion'
import { cn } from '@/lib/utils'
import { focusPast, foldOf, runArrive, runLeave } from './leave'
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
        className={`flex items-center gap-1.5 rounded-full border border-border bg-background px-3 py-1 text-ui font-medium shadow-sm ${POP_IN}`}
      >
        <Icon aria-hidden className={cn('size-3.5', tone)} />
        {label}
      </span>
    </span>
  )
}

interface ItemShape {
  /** An arriving item unfolds from nothing, so the items after it glide aside instead of jumping. */
  grow?: boolean
  /** The wrapper's element: `li` inside a list. */
  as?: 'div' | 'li'
  className?: string
}

interface LeavingProps extends ItemShape {
  state: Pick<Presence<unknown>, 'leaving' | 'entering' | 'outcome'>
  /** Runs once the exit ended, to take the item off the list. */
  onLeft: () => void
  children: ReactNode
}

/** Unfolds an item that arrived after the list first drew, once, when `grow` asks for it. */
function useArrive(ref: RefObject<HTMLElement | null>, arrives: boolean) {
  const first = useRef(arrives)
  const stop = useRef<() => void>(() => undefined)
  useLayoutEffect(() => {
    const element = ref.current
    if (first.current && element !== null && !prefersReducedMotion()) {
      stop.current = runArrive(element, foldOf(element))
    }
  }, [ref])
  return stop
}

/**
 * One item of a list that fades in when it arrives and, once removed, stays inert where it was
 * while it shows its outcome and folds away; with reduced motion it goes at once.
 */
export function Leaving({ state, onLeft, grow = false, as = 'div', className, children }: LeavingProps) {
  const ref = useRef<HTMLDivElement & HTMLLIElement>(null)
  const Tag = as
  const { leaving, entering, outcome } = state
  const left = useEffectEvent(onLeft)
  const hold = outcome !== null
  const arriving = useArrive(ref, grow && entering)
  useLayoutEffect(() => {
    const element = ref.current
    if (!leaving || element === null) {
      return undefined
    }
    arriving.current()
    focusPast(element)
    return runLeave(element, { reduced: prefersReducedMotion(), hold, fold: () => foldOf(element) }, left)
  }, [leaving, hold, arriving])
  return (
    <Tag
      ref={ref}
      data-presence=""
      data-leaving={leaving ? '' : undefined}
      inert={leaving}
      aria-hidden={leaving || undefined}
      className={cn('relative flow-root', entering && !leaving && !grow && ARRIVE_MOTION, className)}
    >
      <div className={cn(hold && `opacity-40 transition-opacity ${QUICK_TIMING} motion-reduce:transition-none`)}>
        {children}
      </div>
      {outcome !== null && <OutcomeMark outcome={outcome} />}
    </Tag>
  )
}

interface LeavingListProps<T> extends ItemShape {
  items: readonly T[]
  keyOf: (item: T) => string
  /** Draws one item; `settle` records what answering it did, just before it is removed. */
  children: (item: T, settle: (outcome: Outcome) => void) => ReactNode
}

/** A list whose removed items leave smoothly, in place, instead of vanishing. */
export function LeavingList<T>({ items, keyOf, children, ...shape }: LeavingListProps<T>) {
  const { entries, left, settle } = usePresence(items, keyOf)
  return entries.map((entry) => (
    <Leaving
      key={entry.key}
      state={entry}
      {...shape}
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
