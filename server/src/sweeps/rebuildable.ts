import type { Task } from '@seti/shared'
import { cleanAgent, cleanRefusal, planClean } from '../storage-clean.js'
import { cloneSweep } from '../store/clone-sweep.js'
import { DAY_MS, lastUses, REBUILDABLE_IDLE_DAYS, sweepJob } from './uses.js'

const REBUILDABLE_REASON = `rebuildable, unused ${String(REBUILDABLE_IDLE_DAYS)}+ days`

/**
 * Removes the agent's rebuildable folders nobody used for `REBUILDABLE_IDLE_DAYS`, through Clean
 * with its checks, and records each removal and refusal for Storage; the bytes freed. Nothing
 * runs while the agent runs a turn or background work.
 */
export async function sweepRebuildable(task: Task, night: string, at = Date.now()): Promise<number> {
  if (cleanRefusal(task) !== null) {
    return 0
  }
  const cutoff = at - REBUILDABLE_IDLE_DAYS * DAY_MS
  const targets = (await planClean(task)).plan.targets
  const used = await lastUses(
    targets.map((target) => target.dir),
    'rebuildable',
    sweepJob(`rebuildable use ${task.id}`),
  )
  const dirs = targets.filter((_target, i) => (used[i] ?? at) < cutoff).map((target) => target.dir)
  if (dirs.length === 0) {
    return 0
  }
  const result = await cleanAgent(task, {
    actor: 'system',
    dirs,
    reason: `Storage's nightly clean, ${REBUILDABLE_REASON}`,
  })
  const row = { night, task_id: task.id, folders: 1 }
  for (const removed of result.removed) {
    const bytes = removed.bytes ?? 0
    await cloneSweep.record({
      ...row,
      path: removed.path,
      action: 'cleaned',
      why: 'rebuildable',
      bytes,
      reason: REBUILDABLE_REASON,
    })
  }
  for (const refused of result.refused) {
    await cloneSweep.record({
      ...row,
      path: refused.path,
      action: 'kept',
      why: 'refused',
      bytes: 0,
      reason: refused.reason,
    })
  }
  return result.freed_bytes
}
