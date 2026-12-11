import { listedStatus, type SubtaskBrief, type TaskDisplayStatus, type TaskListEntry } from '@seti/shared'
import { subtaskTree, type SubagentMark } from '@/lib/subtasks'

/** A row of an agent's subagents list: a runtime's own subagent, or an agent it started. */
export type SubagentRow =
  | { kind: 'subtask'; subtask: SubtaskBrief; depth: number }
  | { kind: 'worker'; worker: TaskListEntry; mark: SubagentMark }

const WORKER_MARK: Record<TaskDisplayStatus, SubagentMark> = {
  running: 'running',
  idle: 'completed',
  complete: 'completed',
  error: 'failed',
  stopped: 'stopped',
  interrupted: 'stopped',
  asking: 'asking',
  blocked: 'blocked',
  waiting: 'stopped',
}

/** A worker's status as the marks a subagent row shows. */
const workerMark = (worker: TaskListEntry): SubagentMark => WORKER_MARK[listedStatus(worker)]

const isLive = (mark: SubagentMark) => mark === 'running' || mark === 'asking' || mark === 'blocked'

const rowMark = (row: SubagentRow): SubagentMark => (row.kind === 'worker' ? row.mark : row.subtask.status)

interface Branch {
  rows: SubagentRow[]
  live: boolean
  /** Start time in epoch milliseconds, parsed once rather than in every comparison. */
  started: number
}

/**
 * Subagents nested under their starters and workers as rows of their own, together: branches
 * still at work or waiting on the user lead, then each in start order.
 */
export function subagentRows(subtasks: readonly SubtaskBrief[], workers: readonly TaskListEntry[]): SubagentRow[] {
  const branches: Branch[] = []
  for (const { subtask, depth } of subtaskTree(subtasks)) {
    const row: SubagentRow = { kind: 'subtask', subtask, depth }
    const last = branches.at(-1)
    if (depth > 0 && last !== undefined) {
      last.rows.push(row)
      last.live ||= subtask.status === 'running'
    } else {
      branches.push({ rows: [row], live: subtask.status === 'running', started: Date.parse(subtask.started_at) })
    }
  }
  for (const worker of workers) {
    const mark = workerMark(worker)
    branches.push({
      rows: [{ kind: 'worker', worker, mark }],
      live: isLive(mark),
      started: Date.parse(worker.created_at),
    })
  }
  const ordered = branches.toSorted((a, b) =>
    a.live === b.live ? a.started - b.started : Number(b.live) - Number(a.live),
  )
  return ordered.flatMap((branch) => branch.rows)
}

/** Each row's mark, for the counts and labels of the list. */
export const subagentMarks = (rows: readonly SubagentRow[]): SubagentMark[] => rows.map(rowMark)
