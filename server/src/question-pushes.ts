import { failed, type Task } from '@seti/shared'
import { reasonGroupsOf, refreshBlocked } from './task-blocked.js'

/** Groups asked before this start count as pushed: the run before told the user about them. */
let startedAt = new Date().toISOString()

/** Question groups a needs-you push already named in this run, oldest first. */
const pushed = new Set<string>()
const PUSHED_KEPT = 1000

function markPushed(groupId: string): void {
  pushed.delete(groupId)
  pushed.add(groupId)
  for (const old of pushed) {
    if (pushed.size <= PUSHED_KEPT) {
      break
    }
    pushed.delete(old)
  }
}

/**
 * Whether a needs-you push about the agent's reason line is news. A line from open questions is
 * news only while one of its groups was never pushed, so each group pushes once, when the agent
 * enters Needs you for it; marks its groups pushed. A failed turn is news of its own.
 */
export async function reasonIsNews(task: Pick<Task, 'id' | 'blocked' | 'status'>): Promise<boolean> {
  if (task.blocked === null || failed(task.status)) {
    return true
  }
  if (reasonGroupsOf(task.id) === undefined) {
    await refreshBlocked(task.id)
  }
  const groups = reasonGroupsOf(task.id) ?? []
  const fresh = groups.some((group) => group.asked_at >= startedAt && !pushed.has(group.id))
  for (const group of groups) {
    markPushed(group.id)
  }
  return groups.length === 0 || fresh
}

/** Forgets what this run pushed and starts its clock again, as a restart does. */
export function restartQuestionPushes(): void {
  pushed.clear()
  startedAt = new Date().toISOString()
}
