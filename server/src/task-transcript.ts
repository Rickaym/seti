import type { Task, TaskDigest } from '@seti/shared'
import { archivedPage } from './archive.js'
import { auditTask } from './audit.js'
import { messages } from './db.js'
import { buildDigest } from './digest.js'
import { hideDirect } from './direct-privacy.js'
import { refuseOnSelf } from './ea-guard.js'
import { openQuerySince, reportTurnEnd, stopTurn } from './runner.js'
import { limitWaits } from './store/limit-waits.js'
import { subtaskBriefs } from './subtask-cache.js'
import { inLane } from './task-lane.js'
import { requireTask } from './tasks.js'

/** Most rows yield no line or share one with a tool result, so read several rows per line. */
const DIGEST_ROWS_PER_LINE = 6
const DIGEST_ROWS_MAX = 1200

/** A page of the task's transcript as the reader may see it, from its archive while archived. */
export async function transcriptPage(id: string, limit: number, before?: number) {
  const task = await requireTask(id)
  const page =
    task.archived_at === null ? await messages.page(task.id, limit, before) : await archivedPage(task.id, limit, before)
  return { ...page, messages: await hideDirect(task.id, page.messages) }
}

/** The task's recent transcript condensed to one line per step. */
export async function taskDigest(id: string, limit: number): Promise<TaskDigest> {
  const rows = (await transcriptPage(id, Math.min(limit * DIGEST_ROWS_PER_LINE, DIGEST_ROWS_MAX))).messages
  const subtasks = await subtaskBriefs(id, openQuerySince(id))
  return { lines: buildDigest(rows, subtasks).slice(-limit) }
}

/** Ends an agent's wait on a usage limit, leaving it stopped; false when it was not waiting. */
async function stopWaiting(id: string): Promise<boolean> {
  const cleared = await inLane(
    id,
    async () => (await requireTask(id)).status === 'waiting' && (await limitWaits.clear(id)),
  )
  if (cleared) {
    await reportTurnEnd(id, 'stopped', null)
  }
  return cleared
}

/**
 * Stops the running turn; its queued messages are taken back unless they are to be delivered. An
 * agent waiting on a usage limit stops waiting instead, and Seti no longer continues it.
 */
export async function stopTask(id: string, options: { deliverQueued?: boolean } = {}): Promise<Task> {
  refuseOnSelf(id, 'stop')
  if (await stopWaiting(id)) {
    await auditTask('task.stopped', await requireTask(id), { limit_wait: true })
    return requireTask(id)
  }
  await stopTurn(id, options)
  await auditTask('task.stopped', await requireTask(id))
  return requireTask(id)
}
