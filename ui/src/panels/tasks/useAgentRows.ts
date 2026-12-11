import { listedStatus, type TaskListEntry } from '@seti/shared'
import { useMemo } from 'react'
import type { AgentRow } from '@/panels/tasks/agent-list'
import type { LiveSubtasks } from '@/panels/tasks/live-subtasks'

/** The agents as the list shows them, with the open agent's subagents counted live. */
export function useAgentRows(
  tasks: readonly TaskListEntry[],
  live: LiveSubtasks | null,
  selectedId: string | null,
): AgentRow[] {
  return useMemo(
    () =>
      tasks.map((task): AgentRow => {
        const fresh = live?.taskId === task.id && task.id === selectedId ? live.running : null
        const running = fresh ?? task.subtask_counts.running
        return { task, running, status: listedStatus(task, running) }
      }),
    [tasks, live, selectedId],
  )
}
