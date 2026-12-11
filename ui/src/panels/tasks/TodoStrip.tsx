import { todoText, type AgentTodo, type TaskDisplayStatus } from '@seti/shared'
import { ChevronRight, ListTodo } from 'lucide-react'
import { memo, useId, useState } from 'react'
import { cn } from '@/lib/utils'
import { PlanRows } from '@/panels/tasks/PlanRows'
import { TodoLight } from '@/panels/tasks/StatusPill'
import { planProgress } from '@/panels/tasks/plan-progress'

const openKey = (taskId: string) => `seti.agent.todos-open.${taskId}`

function storedOpen(taskId: string): boolean {
  try {
    return localStorage.getItem(openKey(taskId)) === '1'
  } catch {
    return false
  }
}

function storeOpen(taskId: string, open: boolean): void {
  try {
    localStorage.setItem(openKey(taskId), open ? '1' : '0')
  } catch {
    // Storage can be blocked; the choice then lasts for this visit only.
  }
}

const LINE = 'px-5 max-md:px-3 in-data-agent-frame:px-2'

function stripLabel(counts: string, lead: AgentTodo | null): string {
  if (lead === null) {
    return `Todos: ${counts}`
  }
  return `Todos: ${counts}; ${lead.status === 'in_progress' ? 'now' : 'next'}: ${todoText(lead)}`
}

/** The classic strip line: where the agent is and how many items are done. */
function StripLine({
  lead,
  agent,
  counts,
  open,
}: {
  lead: AgentTodo | null
  agent: TaskDisplayStatus
  counts: string
  open: boolean
}) {
  return (
    <>
      <ChevronRight className={cn('size-3 shrink-0 transition-transform', open && 'rotate-90')} aria-hidden />
      <ListTodo className="size-3 shrink-0" aria-hidden />
      {lead === null ? (
        <span className="min-w-0 flex-1 truncate font-semibold text-foreground">All done</span>
      ) : (
        <span aria-hidden className="flex min-w-0 flex-1 items-center gap-1.5">
          <TodoLight status={lead.status} agent={agent} />
          <span className={cn('min-w-0 truncate', lead.status === 'in_progress' && 'font-semibold text-foreground')}>
            {todoText(lead)}
          </span>
        </span>
      )}
      <span aria-hidden data-testid="todo-counts" className="shrink-0 tabular-nums">
        {counts}
      </span>
    </>
  )
}

interface TodoStripProps {
  taskId: string
  todos: readonly AgentTodo[]
  /** The agent's status, which an item in progress shows. */
  agent: TaskDisplayStatus
}

/** The classic strip under the header: one line that unfolds into every item, kept per agent. */
export const TodoStrip = memo(function TodoStripView({ taskId, todos, agent }: TodoStripProps) {
  const [open, setOpen] = useState(() => storedOpen(taskId))
  const list = useId()
  const plan = planProgress(todos)
  if (plan === null) {
    return null
  }
  const counts = `${plan.short} done`
  const toggle = () => {
    setOpen(!open)
    storeOpen(taskId, !open)
  }
  return (
    <section aria-label="Todos" data-testid="todo-strip" className="shrink-0 border-b border-border typing:hidden">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? list : undefined}
        aria-label={stripLabel(counts, plan.lead)}
        onClick={toggle}
        className={cn(
          LINE,
          'focus-ring-inset flex h-7 w-full items-center gap-1.5 text-left text-2xs text-muted-foreground hover:bg-accent pointer-coarse:min-h-11',
        )}
      >
        <StripLine lead={plan.lead} agent={agent} counts={counts} open={open} />
      </button>
      {open && (
        <PlanRows
          id={list}
          todos={todos}
          agent={agent}
          className="max-h-48 overflow-y-auto border-t border-border/60 in-data-agent-frame:max-h-32"
          rowClassName={LINE}
        />
      )}
    </section>
  )
})
