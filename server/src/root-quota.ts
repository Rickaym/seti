import { tasks } from './db.js'
import { overQuota, quotaLine, rootMeasure } from './root-size.js'
import { rootSizes } from './store/root-sizes.js'
import type { TurnPreface } from './turn-prompt.js'

/** A working agent's root is walked again for its quota at most this often. */
const QUOTA_CHECK_MS = 60 * 60_000

/**
 * Tells an agent whose root its last walk found over the soft quota, once, at its first turn
 * after that walk: the root's size and its three biggest folders. It never stops the agent.
 */
export async function quotaPreface(taskId: string): Promise<TurnPreface | null> {
  const task = await tasks.get(taskId)
  if (task === undefined || task.root === null) {
    return null
  }
  const last = rootMeasure({ id: task.id, title: task.title, root: task.root }, Date.now(), QUOTA_CHECK_MS)
  if (last === null || !overQuota(last) || last.measured_at === null) {
    return null
  }
  return (await rootSizes.promptedSince(taskId, last.measured_at)) ? null : { text: quotaLine(last), count: 0 }
}
