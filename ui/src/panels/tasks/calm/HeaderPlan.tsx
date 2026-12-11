import type { AgentTodo, TaskDisplayStatus } from '@seti/shared'
import { X } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { cn } from '@/lib/utils'
import { PlanRows } from '@/panels/tasks/PlanRows'
import { leadLine, planProgress, type PlanProgress } from '@/panels/tasks/plan-progress'

interface HeaderPlanProps {
  todos: readonly AgentTodo[]
  /** The agent's status, which an item in progress shows. */
  agent: TaskDisplayStatus
}

interface HeaderPlanItemProps extends HeaderPlanProps {
  /** A grid tile's header, which words the count "2/5" with no bar. */
  compact: boolean
}

/** A quiet dot between the header's facts. */
export function FactDot() {
  return (
    <span aria-hidden className="shrink-0 text-muted-foreground/60">
      &middot;
    </span>
  )
}

/** The plan's progress as one thin bar in the agent's colour. */
function PlanBar({ plan }: { plan: PlanProgress }) {
  return (
    <span
      aria-hidden
      data-testid="plan-progress"
      className="relative h-1 w-16 shrink-0 overflow-hidden rounded-full bg-input"
    >
      <span
        className="absolute inset-y-0 left-0 rounded-full bg-(--agent)"
        style={{ width: `${String((plan.done / plan.total) * 100)}%` }}
      />
    </span>
  )
}

/** The step the plan names, then every step in a list with its own scroll. */
function PlanBody({ plan, todos, agent }: HeaderPlanProps & { plan: PlanProgress }) {
  return (
    <>
      <p
        data-testid="plan-lead"
        className="mb-1 line-clamp-2 shrink-0 border-b border-border px-2.5 py-1.5 text-xs font-medium"
      >
        {leadLine(plan)}
      </p>
      <div data-testid="plan-list" className="min-h-0 flex-1 overflow-y-auto">
        <PlanRows todos={todos} agent={agent} rowClassName="rounded-md px-2.5" />
      </div>
    </>
  )
}

type Form = 'full' | 'short' | 'bar'

/** The widest wording of `count` that fits the room flex leaves it, measured as either changes. */
function useForm(count: string | null) {
  const cell = useRef<HTMLSpanElement>(null)
  const [form, setForm] = useState<Form>('full')
  useLayoutEffect(() => {
    const node = cell.current
    if (node === null) {
      return
    }
    const width = (name: Form) => node.querySelector<HTMLElement>(`[data-form="${name}"]`)?.offsetWidth ?? 0
    const fit = () => {
      const room = node.clientWidth
      if (room >= width('full')) {
        setForm('full')
      } else {
        setForm(room >= width('short') ? 'short' : 'bar')
      }
    }
    const observer = new ResizeObserver(fit)
    observer.observe(node)
    return () => {
      observer.disconnect()
    }
  }, [count])
  return { cell, form }
}

const COUNT = 'col-start-1 row-start-1 w-max'

/** The count that fits the room, "2 of 5" down to "2/5", then the thin bar. */
function FittedCount({ plan, fit }: { plan: PlanProgress; fit: ReturnType<typeof useForm> }) {
  const { cell, form } = fit
  return (
    <>
      <span ref={cell} className="grid min-w-0 overflow-hidden">
        <span data-form="full" data-testid="plan-count" className={cn(COUNT, form !== 'full' && 'invisible')}>
          {plan.text}
        </span>
        <span data-form="short" className={cn(COUNT, form !== 'short' && 'invisible')}>
          {plan.short}
        </span>
      </span>
      <PlanBar plan={plan} />
    </>
  )
}

/**
 * The plan's progress after the state in the agent's header: "2 of 5" and a thin bar. It gives
 * way before the name does, to "2/5" and then the bar alone, and opens the whole plan below it.
 */
export function HeaderPlan({ todos, agent, compact }: HeaderPlanItemProps) {
  const [open, setOpen] = useState(false)
  const plan = planProgress(todos)
  const fit = useForm(plan?.text ?? null)
  if (plan === null) {
    return null
  }
  return (
    <>
      <FactDot />
      <Popover open={open} onOpenChange={setOpen}>
        <Hint text={leadLine(plan)}>
          <PopoverTrigger asChild>
            <button
              type="button"
              data-testid="header-plan"
              data-form={compact ? 'short' : fit.form}
              aria-label={plan.label}
              className={cn(
                'focus-ring flex items-center gap-2 overflow-hidden rounded-md px-1 py-1 text-xs whitespace-nowrap text-muted-foreground tabular-nums hover:text-foreground',
                compact ? 'shrink-0' : 'min-w-20 shrink-100',
              )}
            >
              {compact ? <span data-testid="plan-count">{plan.short}</span> : <FittedCount plan={plan} fit={fit} />}
            </button>
          </PopoverTrigger>
        </Hint>
        <PopoverContent
          side="bottom"
          align="start"
          aria-label="Plan"
          className="max-h-[min(20rem,50dvh)] w-80 gap-0 overflow-hidden rounded-xl p-1"
        >
          <PlanBody plan={plan} todos={todos} agent={agent} />
        </PopoverContent>
      </Popover>
    </>
  )
}

/** The phone header's plan: "2/5" on the line under the name, opening the plan as a bottom sheet. */
export function PhonePlan({ todos, agent }: HeaderPlanProps) {
  const [open, setOpen] = useState(false)
  const plan = planProgress(todos)
  if (plan === null) {
    return null
  }
  return (
    <>
      <FactDot />
      <button
        type="button"
        data-testid="header-plan"
        aria-label={plan.label}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          setOpen(true)
        }}
        className="focus-ring -mx-1 min-h-6 shrink-0 rounded-md px-1 tabular-nums pointer-coarse:-my-2.5 pointer-coarse:min-h-11"
      >
        <span data-testid="plan-count">{plan.short}</span>
      </button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          side="bottom"
          showCloseButton={false}
          aria-describedby={undefined}
          className="max-h-[50dvh] gap-0"
        >
          <div className="flex shrink-0 items-center gap-2 border-b border-border py-1 pr-1 pl-4">
            <SheetTitle className="min-w-0 flex-1 truncate text-sm font-semibold">Plan</SheetTitle>
            <span className="text-xs text-muted-foreground tabular-nums">{plan.text}</span>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Close plan"
              onClick={() => {
                setOpen(false)
              }}
            >
              <X />
            </Button>
          </div>
          <div className="flex min-h-0 flex-1 flex-col p-1">
            <PlanBody plan={plan} todos={todos} agent={agent} />
          </div>
        </SheetContent>
      </Sheet>
    </>
  )
}
