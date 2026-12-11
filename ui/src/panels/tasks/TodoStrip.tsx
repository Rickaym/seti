import { todoProgress, todoText, type AgentTodo, type TaskDisplayStatus } from '@seti/shared'
import { ChevronRight, ChevronUp, ListTodo } from 'lucide-react'
import { memo, useId, useState } from 'react'
import { Hint } from '@/components/Hint'
import { useCalmLayout } from '@/components/theme/layout'
import { cn } from '@/lib/utils'
import { TodoLight } from '@/panels/tasks/StatusPill'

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

const CALM_LINE = 'calm:h-8 calm:gap-2.5 calm:rounded-lg calm:px-0 calm:text-[13px] calm:hover:bg-transparent'

function stripLabel(counts: string, lead: AgentTodo | null): string {
  if (lead === null) {
    return `Todos: ${counts}`
  }
  return `Todos: ${counts}; ${lead.status === 'in_progress' ? 'now' : 'next'}: ${todoText(lead)}`
}

/** The list as shown: open items in the agent's order, then the completed ones. */
function doneLast(todos: readonly AgentTodo[]): AgentTodo[] {
  return [
    ...todos.filter((todo) => todo.status !== 'completed'),
    ...todos.filter((todo) => todo.status === 'completed'),
  ]
}

/** The item the folded line names: the one in progress, else the next one, else none. */
function headline(todos: readonly AgentTodo[]): AgentTodo | null {
  return todoProgress(todos).current ?? todos.find((todo) => todo.status === 'pending') ?? null
}

/** One thin segment per item, filled for the done ones and the one in progress. */
function Segments({ todos }: { todos: readonly AgentTodo[] }) {
  return (
    <span aria-hidden className="flex max-w-40 min-w-0 shrink-0 gap-[3px]">
      {todos.map((todo) => (
        <span
          key={todo.id}
          className={cn('h-1 w-3.5 min-w-1 shrink rounded-full bg-input', todo.status !== 'pending' && 'bg-running')}
        />
      ))}
    </span>
  )
}

/** The Calm plan line over the message box: segments, "2 of 4" and the step under way. */
function PlanLine({ todos, lead, open }: { todos: readonly AgentTodo[]; lead: AgentTodo | null; open: boolean }) {
  const { done, total } = todoProgress(todos)
  const step = lead?.status === 'in_progress' ? done + 1 : done
  return (
    <>
      <Segments todos={todos} />
      <span aria-hidden data-testid="plan-step" className="shrink-0 tabular-nums">
        {step} of {total}
      </span>
      <span aria-hidden className="min-w-0 flex-1 truncate text-foreground">
        {lead === null ? 'All done' : todoText(lead)}
      </span>
      <ChevronUp aria-hidden className={cn('size-3.5 shrink-0 transition-transform', open && 'rotate-180')} />
    </>
  )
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

/** The agent's own todo list under its header: one line of where it is, unfolding into every item. */
export const TodoStrip = memo(function TodoStripView({ taskId, todos, agent }: TodoStripProps) {
  const [calm] = useCalmLayout()
  const [open, setOpen] = useState(() => storedOpen(taskId))
  const list = useId()
  if (todos.length === 0) {
    return null
  }
  const { done, total } = todoProgress(todos)
  const lead = headline(todos)
  const counts = `${String(done)}/${String(total)} done`
  const toggle = () => {
    setOpen(!open)
    storeOpen(taskId, !open)
  }
  return (
    <section
      aria-label="Todos"
      data-testid="todo-strip"
      className="shrink-0 border-b border-border typing:hidden calm:mx-auto calm:flex calm:w-full calm:max-w-180 calm:flex-col-reverse calm:border-b-0"
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? list : undefined}
        aria-label={stripLabel(counts, lead)}
        onClick={toggle}
        className={cn(
          LINE,
          'focus-ring-inset flex h-7 w-full items-center gap-1.5 text-left text-2xs text-muted-foreground hover:bg-accent pointer-coarse:min-h-11',
          CALM_LINE,
        )}
      >
        {calm ? (
          <PlanLine todos={todos} lead={lead} open={open} />
        ) : (
          <StripLine lead={lead} agent={agent} counts={counts} open={open} />
        )}
      </button>
      {open && (
        <ol
          id={list}
          className="max-h-48 overflow-y-auto border-t border-border/60 in-data-agent-frame:max-h-32 calm:mb-1 calm:rounded-[12px] calm:border calm:border-border calm:bg-card calm:py-1"
        >
          {doneLast(todos).map((todo) => (
            <Hint key={todo.id} slow text={todo.content}>
              <li
                data-testid="todo-row"
                data-status={todo.status}
                className={cn(
                  LINE,
                  'flex items-center gap-2 py-1 text-xs pointer-coarse:min-h-9 calm:px-3 calm:text-[13px]',
                )}
              >
                <TodoLight status={todo.status} agent={agent} />
                <span
                  className={cn(
                    'min-w-0 flex-1 truncate',
                    todo.status === 'completed' && 'text-muted-foreground line-through',
                    todo.status === 'in_progress' && 'font-medium',
                  )}
                >
                  {todoText(todo)}
                </span>
              </li>
            </Hint>
          ))}
        </ol>
      )}
    </section>
  )
})
