import type { SubtaskBrief } from '@seti/shared'
import { useMemo } from 'react'
import { useTasks } from '@/hooks/useTasks'
import { subagentRows, type SubagentRow } from '@/lib/subagent-rows'

/** The agent's subagents list: its runtime's own subagents and the listed agents it started. */
export function useSubagentRows(taskId: string, subtasks: readonly SubtaskBrief[]): SubagentRow[] {
  const { tasks } = useTasks()
  return useMemo(
    () =>
      subagentRows(
        subtasks,
        tasks.filter((task) => task.delegated_by === taskId && task.id !== taskId),
      ),
    [taskId, subtasks, tasks],
  )
}
