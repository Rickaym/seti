import { todoText, type AgentTodo, type TaskDisplayStatus } from '@seti/shared'
import { Hint } from '@/components/Hint'
import { MarkdownLine } from '@/components/markdown-text/MarkdownText'
import { plainLine } from '@/components/markdown-text/parsed'
import { cn } from '@/lib/utils'
import { TodoLight } from '@/panels/tasks/StatusPill'

/** The list as shown: open items in the agent's order, then the completed ones. */
function doneLast(todos: readonly AgentTodo[]): AgentTodo[] {
  return [
    ...todos.filter((todo) => todo.status !== 'completed'),
    ...todos.filter((todo) => todo.status === 'completed'),
  ]
}

interface PlanRowsProps {
  todos: readonly AgentTodo[]
  agent: TaskDisplayStatus
  id?: string
  className?: string
  /** The padding of each row. */
  rowClassName: string
}

/** Every item of the agent's plan, each with its light, the open ones first. */
export function PlanRows({ todos, agent, id, className, rowClassName }: PlanRowsProps) {
  return (
    <ol id={id} className={className}>
      {doneLast(todos).map((todo) => (
        <Hint key={todo.id} slow text={plainLine(todo.content)}>
          <li
            data-testid="todo-row"
            data-status={todo.status}
            className={cn('flex items-center gap-2 py-1 text-xs pointer-coarse:min-h-9', rowClassName)}
          >
            <TodoLight status={todo.status} agent={agent} />
            <span
              className={cn(
                'min-w-0 flex-1 truncate',
                todo.status === 'completed' && 'text-muted-foreground line-through',
                todo.status === 'in_progress' && 'font-medium',
              )}
            >
              <MarkdownLine text={todoText(todo)} />
            </span>
          </li>
        </Hint>
      ))}
    </ol>
  )
}
