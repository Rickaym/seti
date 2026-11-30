import { listedStatus, failed, type TaskListEntry } from '@seti/shared'
import { createDismissals, readStored, writeStored } from '@/lib/dismissals'

const DISMISSED_KEY = 'seti.failures.dismissed'
const SINCE_KEY = 'seti.failures.since'

/** More pending failures than this collapse into one toast. */
export const COLLAPSE_ABOVE = 2

/** One failure of one agent: a task's status changes bump its updated_at, so the pair is unique. */
export const failureId = (task: Pick<TaskListEntry, 'id' | 'updated_at'>) => `${task.id}@${task.updated_at}`

/** When this browser first watched; older failures stay in Needs you without a toast. */
export function failuresSince(now: Date = new Date()): string {
  const stored = readStored(SINCE_KEY)
  if (stored !== null) {
    return stored
  }
  const since = now.toISOString()
  writeStored(SINCE_KEY, since)
  return since
}

const failures = createDismissals(DISMISSED_KEY)

export const dismissedFailures = failures.get
export const subscribeDismissed = failures.subscribe
/** Marks failures seen for good in this browser, so no toast raises them again. */
export const dismissFailures = failures.dismiss

/** Agents that failed since `since`, not dismissed, muted or open now; newest first. */
export function pendingFailures(
  tasks: readonly TaskListEntry[],
  { since, dismissed, openId }: { since: string; dismissed: ReadonlySet<string>; openId: string | null },
): TaskListEntry[] {
  return tasks
    .filter(
      (task) =>
        failed(listedStatus(task)) &&
        Date.parse(task.updated_at) > Date.parse(since) &&
        task.id !== openId &&
        !task.notifications_muted &&
        !dismissed.has(failureId(task)),
    )
    .toSorted((a, b) => b.updated_at.localeCompare(a.updated_at))
}
