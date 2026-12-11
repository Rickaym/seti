import {
  todoProgress,
  todoText,
  type LinkedPrState,
  type PullRequest,
  type TaskDisplayStatus,
  type TaskListEntry,
} from '@seti/shared'
import { failingChecks } from '@/panels/tasks/pr-ci'
import { reasonLine } from '@/panels/tasks/status-label'

/** A PR as a resting row shows it: its number, its state in a word or two, and its full name. */
export interface PrMeta {
  number: string
  state: string
  /** CI failed on it: the one state a row marks in the failure colour. */
  failing: boolean
  label: string
}

/** The PR a resting row speaks for: the one linked last. */
export const rowPrUrl = (task: Pick<TaskListEntry, 'pr_urls'>): string | null => task.pr_urls.at(-1) ?? null

const prNumber = (url: string): string | null => /\/pull\/(\d+)/.exec(url)?.[1] ?? null

const plural = (count: number, one: string, many: string) => `${String(count)} ${count === 1 ? one : many}`

function openState(pr: PullRequest): Pick<PrMeta, 'state' | 'failing' | 'label'> {
  if (pr.ci === 'failure') {
    const count = Math.max(1, failingChecks(pr).length)
    return { state: `${String(count)} failing`, failing: true, label: plural(count, 'check fails', 'checks fail') }
  }
  if (pr.mergeable === 'conflicting') {
    return { state: 'conflicts', failing: false, label: 'conflicts with its base' }
  }
  if (pr.ci === 'pending') {
    return { state: 'pending', failing: false, label: 'checks running' }
  }
  if (pr.ci === 'success') {
    return { state: 'passing', failing: false, label: 'checks pass' }
  }
  return { state: '', failing: false, label: 'open' }
}

/** What a resting row says about its PR, from its last polled state and, while open, its checks. */
export function prMeta(url: string, linked: LinkedPrState | undefined, open: PullRequest | undefined): PrMeta | null {
  const number = prNumber(url)
  if (number === null) {
    return null
  }
  if (linked === 'merged' || linked === 'closed') {
    return { number, state: linked, failing: false, label: `PR ${number} ${linked}` }
  }
  if (open === undefined) {
    return { number, state: '', failing: false, label: `PR ${number}` }
  }
  const state = openState(open)
  return { number, ...state, label: `PR ${number}, ${state.label}` }
}

/** How far a running agent is through its todo list, as "2/4"; null with none left to do. */
export function stepCount(task: Pick<TaskListEntry, 'todos'>): { text: string; label: string } | null {
  const { done, total } = todoProgress(task.todos)
  if (total === 0 || done === total) {
    return null
  }
  return { text: `${String(done)}/${String(total)}`, label: `${String(done)} of ${String(total)} steps done` }
}

/** What a running agent does now: the line it set itself, else the todo item in progress. */
export function liveLine(
  task: Pick<TaskListEntry, 'blocked' | 'last_error' | 'status_line' | 'todos'>,
  status: TaskDisplayStatus,
): string | null {
  const own = reasonLine(task, status)
  if (own !== null) {
    return own
  }
  const current = todoProgress(task.todos).current
  return current === null ? null : todoText(current)
}
