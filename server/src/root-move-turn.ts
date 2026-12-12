import path from 'node:path'
import type { TaskStatus } from '@seti/shared'
import { audit } from './audit.js'
import { now, tasks } from './db.js'
import { graceDay, MOVE_GRACE_MS } from './root-tmp.js'
import { rootMoves } from './store/root-moves.js'
import { rootSizes } from './store/root-sizes.js'
import type { TurnPreface } from './turn-prompt.js'

/** Tells a moved agent, once, at its first turn after the move, where its folders are now. */
export async function rootMovePreface(taskId: string): Promise<TurnPreface | null> {
  const row = await rootMoves.get(taskId)
  if (row?.state !== 'moved' || (await rootSizes.promptedSince(taskId, row.at))) {
    return null
  }
  const task = await tasks.get(taskId)
  if (task === undefined) {
    return null
  }
  const until = graceDay(Date.parse(row.at) + MOVE_GRACE_MS)
  const where =
    `Seti moved your folders into your root ${row.root} while you were idle: your working directory is ` +
    `${task.cwd} and your files are in ${path.join(row.root, 'files')}. `
  const text =
    row.record?.sandboxed === false
      ? `${where}Your old paths link to the new ones, your home is unchanged, and your /tmp is now ` +
        `${path.join(row.root, 'rw', 'tmp')}.`
      : `${where}Your old paths link to the new ` +
        'ones on the host but not inside your sandbox, so rebuild a venv or a script that names an old path. ' +
        `Your /tmp and caches stay as they are until ${until}; after that the nightly sweep empties /tmp ` +
        'entries nobody touched for two days.'
  return { text, count: 0 }
}

/**
 * Records how a moved agent's first turn after the move ended well: whether it carried on the
 * session it had, which is the evidence that lets further agents move (DRM-21). A turn that
 * failed or stopped is not that turn; the next one that ends well is.
 */
export async function checkMovedTurn(taskId: string, status: TaskStatus): Promise<void> {
  if (status !== 'idle') {
    return
  }
  const row = await rootMoves.get(taskId)
  const task = await tasks.get(taskId)
  if (row?.state !== 'moved' || row.first_turn_at !== null || task === undefined) {
    return
  }
  const resumed = row.session_id === null || task.session_id === row.session_id
  if (!(await rootMoves.firstTurn(taskId, now(), resumed))) {
    return
  }
  await audit.record({
    actor: 'system',
    kind: 'task.root_move_checked',
    subject_type: 'task',
    subject_id: taskId,
    summary: resumed
      ? `Task "${task.title}" ran its first turn after its move and carried on its session`
      : `Task "${task.title}" ran its first turn after its move in a new session; no more agents move`,
    detail: { resumed, session_id: task.session_id, previous_session_id: row.session_id, root: row.root },
  })
}
