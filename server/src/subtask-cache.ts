import type { AgentTodo, MessagePage, Subtask, SubtaskBrief } from '@seti/shared'
import type { ShellIndex } from './background-shells.js'
import { messages } from './db.js'
import type { Folded } from './saved-folds.js'
import { subtaskMessages, subtaskPrs } from './store/subtasks.js'
import { TaskFold, UNCHANGED, type FoldChanges } from './task-fold.js'

const folds = new Map<string, TaskFold>()

async function foldOf(taskId: string): Promise<Folded> {
  const fold = folds.get(taskId) ?? new TaskFold(taskId)
  folds.set(taskId, fold)
  return fold.current()
}

/** The subtasks with the PRs linked to each; tasks without subtasks skip the query. */
async function withPrs<T extends SubtaskBrief>(taskId: string, subtasks: T[]): Promise<T[]> {
  if (subtasks.length === 0) {
    return subtasks
  }
  const links = await subtaskPrs.ofTask(taskId)
  return links.size === 0
    ? subtasks
    : subtasks.map((subtask) => ({ ...subtask, pr_urls: links.get(subtask.tool_use_id) ?? [] }))
}

/** Subtasks of a task, reading only the messages stored since the previous call. */
export const subtaskBriefs = async (taskId: string, openSince: number | null): Promise<SubtaskBrief[]> =>
  withPrs(taskId, (await foldOf(taskId)).subtasks.briefs(openSince))

/** The todo list of the task's agent, reading only the messages stored since the previous call. */
export const agentTodos = async (taskId: string): Promise<AgentTodo[]> => (await foldOf(taskId)).todos.todos()

/** One subtask as the list shows it, found by any of its tool use ids. */
export async function subtaskBrief(
  taskId: string,
  toolUseId: string,
  openSince: number | null,
): Promise<SubtaskBrief | null> {
  const found = (await foldOf(taskId)).subtasks.find(toolUseId, openSince)
  return found && ((await withPrs(taskId, [found]))[0] ?? found)
}

/** One subtask with its prompt and final report, which are read from the messages that hold them. */
export async function subtaskOf(taskId: string, toolUseId: string, openSince: number | null): Promise<Subtask | null> {
  const found = await subtaskBrief(taskId, toolUseId, openSince)
  if (found === null) {
    return null
  }
  const { subtasks } = await foldOf(taskId)
  const rows = await messages.byIds(taskId, subtasks.sources(toolUseId))
  return { ...found, ...subtasks.texts(toolUseId, rows) }
}

/** The task's background shells, reading only the messages stored since the previous call. */
export const shellIndex = async (taskId: string): Promise<ShellIndex> => (await foldOf(taskId)).shells

/** What new messages changed; nothing for tasks nobody has asked about yet. */
export async function foldedChanges(taskId: string): Promise<FoldChanges> {
  return (await folds.get(taskId)?.catchUp()) ?? UNCHANGED
}

/** Whether a subtask was running in the query that started at message `since`. */
export const hadRunningSubtask = async (taskId: string, since: number) =>
  (await foldOf(taskId)).subtasks.briefs(since).some((subtask) => subtask.status === 'running')

export const subtaskPage = async (
  taskId: string,
  subtask: Subtask,
  limit: number,
  before?: number,
): Promise<MessagePage> => subtaskMessages.page(taskId, subtask.tool_use_ids, limit, before)

/** Drops what the task's messages were folded into, the saved copy too. */
export function forgetSubtasks(taskId: string): void {
  void (folds.get(taskId) ?? new TaskFold(taskId)).drop()
  folds.delete(taskId)
}
