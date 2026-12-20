import {
  ASKED_IN_REPLY,
  classifyFailure,
  diskWaitLine,
  INTERRUPTED,
  LIMIT_WAIT_LABEL,
  limitWaitLine,
  type Task,
  type TaskDisplayStatus,
} from '@seti/shared'
import { resetClock } from '@/components/account/format'

const LABELS: Partial<Record<TaskDisplayStatus, string>> = {
  asking: 'asks you',
  blocked: 'waits on you',
  waiting: 'waiting',
}

/** How a status reads on pills, glyph names and the legend. */
export const statusLabel = (status: TaskDisplayStatus): string => LABELS[status] ?? status

/** What the unseen dot means, on the dot and in the hint of a row that has one. */
export const UNSEEN_HINT = 'Unseen: finished since you last looked'

/** Success and warning lean toward the text colour so every glyph keeps 3:1 on its row. */
export const GLYPH_COLOUR: Readonly<Record<TaskDisplayStatus, string>> = {
  running: 'text-running',
  idle: 'text-[color-mix(in_srgb,var(--success)_70%,var(--foreground))]',
  complete: 'text-[color-mix(in_srgb,var(--success)_70%,var(--foreground))]',
  error: 'text-destructive',
  stopped: 'text-muted-foreground',
  interrupted: 'text-[color-mix(in_srgb,var(--warning)_60%,var(--foreground))]',
  asking: 'text-[color-mix(in_srgb,var(--warning)_60%,var(--foreground))]',
  blocked: 'text-[color-mix(in_srgb,var(--warning)_60%,var(--foreground))]',
  waiting: 'text-muted-foreground',
}

export function subagentsHint(subagents: number): string | undefined {
  if (subagents === 0) {
    return undefined
  }
  return `${String(subagents)} ${subagents === 1 ? 'subagent' : 'subagents'} running`
}

/** The status marker's tooltip, which an agent row accent takes over while it hides the marker. */
export function statusLightTitle(status: TaskDisplayStatus, subagents: number): string {
  const hint = subagentsHint(subagents)
  const label = statusLabel(status)
  return hint === undefined ? label : `${label}: ${hint}`
}

/** What a waiting agent waits for: its usage limit, or disk space or memory under Seti's floors. */
export type WaitKind = 'limit' | 'disk' | 'memory'

export const waitKind = (task: Partial<Pick<Task, 'disk_wait'>>): WaitKind => task.disk_wait?.resource ?? 'limit'

/** The waiting state in words for one agent, where the agent is known. */
export const WAIT_LABELS: Readonly<Record<WaitKind, string>> = {
  limit: 'waiting for limit',
  disk: 'waits for disk space',
  memory: 'waits for memory',
}

/** A waiting agent's line: when Seti continues it, in the reader's clock. */
export function limitLine(task: Pick<Task, 'limit_wait'>, now = Date.now()): string {
  const wait = task.limit_wait
  return wait === null ? LIMIT_WAIT_LABEL : limitWaitLine(wait, (at) => resetClock(at, at.getTime() - now))
}

/**
 * The line an agent's row shows after its title: why it waits on the user, why its turn failed,
 * when a usage limit lets it go on, how far the disk or memory is from its floor, or that it
 * asked in its reply, else the status line it set.
 */
export function reasonLine(
  task: Pick<Task, 'blocked' | 'last_error' | 'status_line'> &
    Partial<Pick<Task, 'limit_wait' | 'disk_wait' | 'sandbox' | 'runtime'>>,
  status: TaskDisplayStatus,
): string | null {
  if (task.blocked !== null) {
    return task.blocked
  }
  if (status === 'waiting') {
    const disk = task.disk_wait ?? null
    return disk === null ? limitLine({ limit_wait: task.limit_wait ?? null }) : diskWaitLine(disk)
  }
  if (status === 'error') {
    return classifyFailure(task.last_error ?? '', { sandboxed: task.sandbox, runtime: task.runtime }).title
  }
  if (status === 'interrupted') {
    return INTERRUPTED.title
  }
  return status === 'asking' ? ASKED_IN_REPLY : task.status_line
}
