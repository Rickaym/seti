import type { AgentTodo, TaskDisplayStatus } from '@seti/shared'
import { TodoStrip } from '@/panels/tasks/TodoStrip'
import { HeaderPlan } from '@/panels/tasks/calm/HeaderPlan'
import { stepNow } from '@/panels/tasks/plan-progress'

interface PlanPlaces {
  calm: boolean
  /** The agent shows in a grid tile, whose compact header words the count short. */
  tile: boolean
  running: boolean
  taskId: string
  todos: readonly AgentTodo[]
  agent: TaskDisplayStatus
}

/** Where an agent's plan shows: Calm's header item and step caption, or the classic strip. */
export function planPlaces({ calm, tile, running, taskId, todos, agent }: PlanPlaces) {
  if (!calm) {
    return { header: null, strip: <TodoStrip taskId={taskId} todos={todos} agent={agent} />, step: null }
  }
  return {
    header: <HeaderPlan todos={todos} agent={agent} compact={tile} />,
    strip: null,
    step: running ? stepNow(todos) : null,
  }
}
