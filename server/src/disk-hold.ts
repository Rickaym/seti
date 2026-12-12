import { audit } from './audit.js'
import { now, tasks } from './db.js'
import { floorDisk, freshFloorRefusal, refreshWaiting } from './disk-floor.js'
import { fromDelegate } from './ea-guard.js'
import { HttpError } from './http.js'
import { diskWaits, type HeldMessage } from './store/disk-waits.js'
import { limitWaits } from './store/limit-waits.js'
import { publish } from './task-events.js'

/** Agents whose held messages Seti sends now; their sends pass the floor. */
const releasing = new Set<string>()

/** Sends an agent's held messages past the floor, as the release after the disk has room does. */
export async function asRelease<T>(taskId: string, send: () => Promise<T>): Promise<T> {
  releasing.add(taskId)
  try {
    return await send()
  } finally {
    releasing.delete(taskId)
  }
}

async function hold(taskId: string, message: HeldMessage): Promise<void> {
  const disk = floorDisk()
  const room = { free: disk?.free_bytes ?? 0, floor: disk?.floor_bytes ?? 0 }
  await limitWaits.clear(taskId)
  await diskWaits.hold(taskId, message, now(), room)
  await tasks.setStatus(taskId, 'waiting', null)
  publish(taskId, { type: 'status', status: 'waiting' })
  await refreshWaiting()
  const title = (await tasks.get(taskId))?.title ?? taskId
  await audit.record({
    actor: 'system',
    kind: 'task.disk_held',
    subject_type: 'task',
    subject_id: taskId,
    summary: `Held ${message.prompt === null ? 'updates' : 'a message'} for task "${title}" until the disk has room`,
    detail: {
      title,
      free_bytes: room.free,
      floor_bytes: room.floor,
      ...(message.retry === true ? { retry: true } : {}),
    },
  })
}

/**
 * Holds what would start a new turn while a disk is under Seti's floor, and keeps the agent
 * waiting for space; true when held. A message to a running turn joins it as before. The EA,
 * agents and mods get the floor's reason instead of a hold for words of their own, so nothing
 * goes out later in their name; their updates wait like anyone's. An agent that waits already
 * holds what comes next too, so its messages keep their order.
 */
export async function holdForDisk(taskId: string, message: HeldMessage, running: boolean): Promise<boolean> {
  if (running || releasing.has(taskId)) {
    return false
  }
  const refusal = await freshFloorRefusal()
  if (refusal === null && !(await diskWaits.has(taskId))) {
    return false
  }
  if (refusal !== null && message.prompt !== null && fromDelegate()) {
    throw new HttpError(409, refusal)
  }
  await hold(taskId, message)
  return true
}

/** Refuses a new agent, a clone or a worktree while a disk is under the floor, for anyone. */
export async function refuseUnderFloor(): Promise<void> {
  const refusal = await freshFloorRefusal()
  if (refusal !== null) {
    throw new HttpError(409, refusal)
  }
}
