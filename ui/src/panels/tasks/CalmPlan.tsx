import { todoProgress, todoText, type AgentTodo, type TaskDisplayStatus } from '@seti/shared'
import { ChevronUp } from 'lucide-react'
import { useState } from 'react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'
import { PlanRows } from '@/panels/tasks/PlanRows'

/** Past this many steps the strip draws one bar instead of a segment per step. */
const MAX_SEGMENTS = 12

/** One thin segment per step, filled for the done ones and the one in progress. */
function Segments({ todos }: { todos: readonly AgentTodo[] }) {
  return (
    <span aria-hidden data-testid="plan-progress" className="flex w-max max-w-40 shrink-0 gap-[3px] overflow-hidden">
      {todos.map((todo) => (
        <span
          key={todo.id}
          className={cn('h-1 w-3.5 min-w-1 shrink rounded-full bg-input', todo.status !== 'pending' && 'bg-(--agent)')}
        />
      ))}
    </span>
  )
}

/** A long plan's progress as one continuous bar. */
function Bar({ todos }: { todos: readonly AgentTodo[] }) {
  const reached = todos.filter((todo) => todo.status !== 'pending').length
  return (
    <span
      aria-hidden
      data-testid="plan-progress"
      className="relative h-1 w-24 shrink-0 overflow-hidden rounded-full bg-input"
    >
      <span
        className="absolute inset-y-0 left-0 rounded-full bg-(--agent)"
        style={{ width: `${String((reached / todos.length) * 100)}%` }}
      />
    </span>
  )
}

interface CalmPlanProps {
  todos: readonly AgentTodo[]
  /** The step the line names: the one in progress, else the next one, else none. */
  lead: AgentTodo | null
  label: string
  agent: TaskDisplayStatus
}

/**
 * The Calm plan over the message box: progress, "2 of 4" and the step under way on one line. The
 * whole plan opens only from that line, as a popover with its own scroll, and starts closed.
 */
export function CalmPlan({ todos, lead, label, agent }: CalmPlanProps) {
  const [open, setOpen] = useState(false)
  const { done, total } = todoProgress(todos)
  const step = lead?.status === 'in_progress' ? done + 1 : done
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={label}
          className="focus-ring-inset flex h-8 w-full min-w-0 items-center gap-2.5 rounded-lg text-left text-[13px] text-muted-foreground pointer-coarse:min-h-11"
        >
          {todos.length > MAX_SEGMENTS ? <Bar todos={todos} /> : <Segments todos={todos} />}
          <span aria-hidden data-testid="plan-step" className="shrink-0 tabular-nums">
            {step} of {total}
          </span>
          <span aria-hidden data-testid="plan-lead" className="min-w-0 flex-1 truncate text-foreground">
            {lead === null ? 'All done' : todoText(lead)}
          </span>
          <ChevronUp aria-hidden className={cn('size-3.5 shrink-0 transition-transform', open && 'rotate-180')} />
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        aria-label="Plan"
        className="max-h-[min(20rem,50dvh)] w-(--radix-popover-trigger-width) gap-0 overflow-y-auto rounded-[12px] p-1"
      >
        <PlanRows todos={todos} agent={agent} rowClassName="rounded-md px-2.5 text-[13px]" />
      </PopoverContent>
    </Popover>
  )
}
