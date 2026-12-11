import type { TaskDisplayStatus, TaskListEntry } from '@seti/shared'
import { useCurrentWorkspace } from '@/hooks/useWorkspaces'
import { statusLabel } from '@/panels/tasks/status-label'

/** Where the agent works, as the crumb before its name: its repo, else its workspace. */
export function useCrumb(task: Pick<TaskListEntry, 'repo_slug' | 'workspace_id'>): string | null {
  const { workspaces } = useCurrentWorkspace()
  if (task.repo_slug !== null) {
    return task.repo_slug.split('/').at(-1) ?? task.repo_slug
  }
  return workspaces.find((workspace) => workspace.id === task.workspace_id)?.name ?? null
}

/** The state in a word, as the header's mark reads it: "Needs you", "Running". */
export function stateWord(status: TaskDisplayStatus): string {
  const label = statusLabel(status)
  return label.charAt(0).toUpperCase() + label.slice(1)
}
