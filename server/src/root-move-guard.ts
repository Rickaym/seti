import { HttpError } from './http.js'
import { rootMoves } from './store/root-moves.js'
import { setStall } from './task-blocked.js'

/** Agents whose folders this process moves or puts back right now, with how many such runs. */
const moving = new Map<string, number>()

/** Whether this process moves or puts back the agent's folders right now. */
export const movingNow = (taskId: string): boolean => moving.has(taskId)

/** Runs a move or an undo of the agent's folders, during which nothing else may start in it. */
export async function whileMoving<T>(taskId: string, work: () => Promise<T>): Promise<T> {
  moving.set(taskId, (moving.get(taskId) ?? 0) + 1)
  try {
    return await work()
  } finally {
    const left = (moving.get(taskId) ?? 1) - 1
    if (left === 0) {
      moving.delete(taskId)
      await showMoveStall(taskId)
    } else {
      moving.set(taskId, left)
    }
  }
}

/** The plain reason an agent cannot start now because of a move of its folders, or null. */
export async function midMoveReason(taskId: string): Promise<string | null> {
  if (moving.has(taskId)) {
    return 'Seti is moving its folders into its root; it starts again when that ends'
  }
  const state = (await rootMoves.get(taskId))?.state
  if (state === 'moving' || state === 'undoing') {
    return 'A move of its folders was cut off; Seti takes it back when it starts'
  }
  return state === 'stuck' ? `Its folder move failed halfway; run seti roots undo ${taskId}` : null
}

/** Refuses to start a turn or a session of an agent caught in a move of its folders. */
export async function refuseMidMove(taskId: string): Promise<void> {
  const reason = await midMoveReason(taskId)
  if (reason !== null) {
    throw new HttpError(409, reason)
  }
}

/** Clears an agent's move from Needs you once its folders are whole again. */
export async function clearMoveStall(taskId: string): Promise<void> {
  await setStall(taskId, 'move', null)
}

/** Shows an agent a move left half done in Needs you, with its reason, or clears it. */
export async function showMoveStall(taskId: string): Promise<void> {
  await setStall(taskId, 'move', await midMoveReason(taskId))
}
