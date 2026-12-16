import type { AgentTodo, TaskDisplayStatus } from '@seti/shared'
import { X } from 'lucide-react'
import { useState } from 'react'
import { Hint } from '@/components/Hint'
import { MarkdownLine } from '@/components/markdown-text/MarkdownText'
import { plainLine } from '@/components/markdown-text/parsed'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { PlanRows } from '@/panels/tasks/PlanRows'
import { leadLine, planProgress, type PlanProgress } from '@/panels/tasks/plan-progress'

interface HeaderPlanProps {
  todos: readonly AgentTodo[]
  /** The agent's status, which an item in progress shows. */
  agent: TaskDisplayStatus
}

/** A quiet dot between the header's facts. */
export function FactDot() {
  return (
    <span aria-hidden className="shrink-0 text-meta text-muted-foreground/60">
      &middot;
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
        <MarkdownLine text={leadLine(plan)} />
      </p>
      <div data-testid="plan-list" className="min-h-0 flex-1 overflow-y-auto">
        <PlanRows todos={todos} agent={agent} rowClassName="rounded-md px-2.5" />
      </div>
    </>
  )
}

/** The plan's progress after the state in the agent's header, "2/5", opening the whole plan. */
export function HeaderPlan({ todos, agent }: HeaderPlanProps) {
  const [open, setOpen] = useState(false)
  const plan = planProgress(todos)
  if (plan === null) {
    return null
  }
  return (
    <>
      <FactDot />
      <Popover open={open} onOpenChange={setOpen}>
        <Hint text={plainLine(leadLine(plan))}>
          <PopoverTrigger asChild>
            <button
              type="button"
              data-testid="header-plan"
              aria-label={plan.label}
              className="focus-ring -mx-1 shrink-0 rounded-md px-1 py-1 text-meta whitespace-nowrap text-muted-foreground tabular-nums hover:text-foreground"
            >
              <span data-testid="plan-count">{plan.short}</span>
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
        className="focus-ring touch-hit relative -mx-1 min-h-6 shrink-0 rounded-md px-1 tabular-nums pointer-coarse:-my-2.5 pointer-coarse:min-h-11"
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
            <SheetTitle className="min-w-0 flex-1 truncate">Plan</SheetTitle>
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
