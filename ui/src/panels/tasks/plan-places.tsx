import type { AgentTodo, TaskDisplayStatus } from '@seti/shared'
import { TodoStrip } from '@/panels/tasks/TodoStrip'
import { stepNow } from '@/panels/tasks/plan-progress'

interface PlanPlaces {
  calm: boolean
  running: boolean
  taskId: string
  todos: readonly AgentTodo[]
  agent: TaskDisplayStatus
}

/** Where an agent's plan shows: Calm's step caption, or the classic strip. */
export function planPlaces({ calm, running, taskId, todos, agent }: PlanPlaces) {
  if (!calm) {
    return { strip: <TodoStrip taskId={taskId} todos={todos} agent={agent} />, step: null }
  }
  return {
    strip: null,
    step: running ? stepNow(todos) : null,
  }
}
