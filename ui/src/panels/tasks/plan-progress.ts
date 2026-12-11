import { todoProgress, todoText, type AgentTodo } from '@seti/shared'

/** How far an agent is through its plan, in the one wording its header, list and row share. */
export interface PlanProgress {
  /** Steps completed; the one in progress is not counted yet. */
  done: number
  total: number
  /** "2 of 5". */
  text: string
  /** "2/5". */
  short: string
  /** "2 of 5 steps done". */
  label: string
  /** The step the plan names: the one in progress, else the next one; null once all are done. */
  lead: AgentTodo | null
}

/** The plan's progress by steps completed; null for an agent without a plan. */
export function planProgress(todos: readonly AgentTodo[]): PlanProgress | null {
  const { done, total, current } = todoProgress(todos)
  if (total === 0) {
    return null
  }
  const [counted, of] = [String(done), String(total)]
  return {
    done,
    total,
    text: `${counted} of ${of}`,
    short: `${counted}/${of}`,
    label: `${counted} of ${of} steps done`,
    lead: current ?? todos.find((todo) => todo.status === 'pending') ?? null,
  }
}

/** The step under way as it reads now, or null when none is in progress. */
export function stepNow(todos: readonly AgentTodo[]): string | null {
  const { current } = todoProgress(todos)
  return current === null ? null : todoText(current)
}

/** The step the plan names, with whether it is under way or next: "Now: Running tests". */
export function leadLine(plan: PlanProgress): string {
  if (plan.lead === null) {
    return 'All done'
  }
  return `${plan.lead.status === 'in_progress' ? 'Now' : 'Next'}: ${todoText(plan.lead)}`
}
