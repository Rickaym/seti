import { listedStatus, noteTaskId, waitsOnYou, type PendingRequests, type TaskListEntry } from '@seti/shared'

/** Whether the page shows what concerns a workspace; null is no workspace, which always shows. */
export type HearsWorkspace = (workspaceId: string | null) => boolean

/** What the page shows about agents: their own workspace's, and what belongs to none. */
export interface AttentionScope {
  /** Whether something about this agent shows here; an agent the list does not know shows. */
  hearsTask: (taskId: string | null) => boolean
  hears: HearsWorkspace
}

/** The one rule the notification stack, Needs you, the status bar and request lists share. */
export function attentionScope(tasks: readonly TaskListEntry[], hears: HearsWorkspace): AttentionScope {
  const workspaceOf = new Map(tasks.map((task) => [task.id, task.workspace_id]))
  return {
    hears,
    hearsTask: (taskId) => {
      if (taskId === null) {
        return true
      }
      const workspace = workspaceOf.get(taskId)
      return workspace === undefined || hears(workspace)
    },
  }
}

/** The agents in scope that need the user, as Needs you and its count show them. */
export const scopedNeedsYou = (tasks: readonly TaskListEntry[], scope: AttentionScope): TaskListEntry[] =>
  tasks.filter((task) => waitsOnYou(task, listedStatus(task)) && scope.hears(task.workspace_id))

/** The pending requests of agents in scope; the rest wait in their own workspace. */
export function scopedRequests(requests: PendingRequests, scope: AttentionScope): PendingRequests {
  const { hearsTask } = scope
  return {
    questions: requests.questions.filter((question) => hearsTask(question.task_id)),
    access: requests.access.filter((request) => hearsTask(request.task_id)),
    permissions: requests.permissions.filter((request) => hearsTask(request.task_id)),
    notes: requests.notes.filter((note) => hearsTask(noteTaskId(note))),
    shares: requests.shares.filter((share) => hearsTask(share.task_id)),
  }
}
