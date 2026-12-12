import type { TaskDisplayStatus, TaskListEntry } from '@seti/shared'
import { useCurrentWorkspace } from '@/hooks/useWorkspaces'
import { statusLabel } from '@/panels/tasks/status-label'

/**
 * Where the agent works, as the crumb before its name, when that adds to what the screen says:
 * its repo, else its workspace while another one is open.
 */
export function useCrumb(task: Pick<TaskListEntry, 'repo_slug' | 'workspace_id'>): string | null {
  const { workspaces, currentId } = useCurrentWorkspace()
  if (task.repo_slug !== null) {
    return task.repo_slug.split('/').at(-1) ?? task.repo_slug
  }
  if (task.workspace_id === currentId) {
    return null
  }
  return workspaces.find((workspace) => workspace.id === task.workspace_id)?.name ?? null
}

/** Calm names the blocked state as its Needs you group does. */
const CALM_WORDS: Partial<Record<TaskDisplayStatus, string>> = { blocked: 'needs you' }

/** The state in a word, as the header's mark reads it: "Needs you", "Running". */
export function stateWord(status: TaskDisplayStatus): string {
  const label = CALM_WORDS[status] ?? statusLabel(status)
  return label.charAt(0).toUpperCase() + label.slice(1)
}
