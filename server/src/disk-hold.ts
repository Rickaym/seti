import type { Task } from '@seti/shared'
import { audit } from './audit.js'
import { now, tasks } from './db.js'
import { floorDisk, freshFloorRefusal } from './disk-floor.js'
import { fromDelegate } from './ea-guard.js'
import { HttpError } from './http.js'
import { freshMemoryRefusal, memoryRoom, refreshWaiters } from './memory-floor.js'
import { diskWaits, type HeldMessage, type WaitRoom } from './store/disk-waits.js'
import { limitWaits } from './store/limit-waits.js'
import { publish } from './task-events.js'

/** Agents whose held messages Seti sends now; their sends pass the floors. */
const releasing = new Set<string>()

/** Sends an agent's held messages past the floors, as the release once there is room does. */
export async function asRelease<T>(taskId: string, send: () => Promise<T>): Promise<T> {
  releasing.add(taskId)
  try {
    return await send()
  } finally {
    releasing.delete(taskId)
  }
}

const HELD_UNTIL = { disk: 'the disk has room', memory: 'memory has room' } as const

/** The disk's room under its floor, else available memory against what a turn needs. */
function roomNow(disk: string | null): WaitRoom {
  if (disk !== null) {
    const nearest = floorDisk()
    return { resource: 'disk', free: nearest?.free_bytes ?? 0, floor: nearest?.floor_bytes ?? 0 }
  }
  return memoryRoom()
}

/** The user wrote it themselves, so it starts before Seti's, the EA's, agents' and mods' turns. */
const userTurn = (message: HeldMessage) => message.prompt !== null && message.from === undefined && !fromDelegate()

/** Records the hold with the room the agent waits for, never the message. */
async function auditHold(task: Task | undefined, taskId: string, message: HeldMessage): Promise<void> {
  const title = task?.title ?? taskId
  const wait = task?.disk_wait ?? null
  const resource = wait?.resource ?? 'disk'
  const what = message.prompt === null ? 'updates' : 'a message'
  await audit.record({
    actor: 'system',
    kind: resource === 'memory' ? 'task.memory_held' : 'task.disk_held',
    subject_type: 'task',
    subject_id: taskId,
    summary: `Held ${what} for task "${title}" until ${HELD_UNTIL[resource]}`,
    detail: {
      title,
      free_bytes: wait?.free_bytes ?? 0,
      [resource === 'memory' ? 'needed_bytes' : 'floor_bytes']: wait?.floor_bytes ?? 0,
      ...(message.retry === true ? { retry: true } : {}),
    },
  })
}

async function hold(taskId: string, message: HeldMessage, room: WaitRoom | null): Promise<void> {
  await limitWaits.clear(taskId)
  await diskWaits.hold(taskId, message, { at: now(), room, user: userTurn(message) })
  await tasks.setStatus(taskId, 'waiting', null)
  publish(taskId, { type: 'status', status: 'waiting' })
  await refreshWaiters()
  await auditHold(await tasks.get(taskId), taskId, message)
}

/**
 * Holds what would start a new turn while a disk is under Seti's floor or available memory is
 * under its own, and keeps the agent waiting for room; true when held. A message to a running
 * turn joins it as before. Under the disk floor the EA, agents and mods get the floor's reason
 * instead of a hold for words of their own, so nothing goes out hours later in their name; a
 * memory wait is short, so theirs waits behind the user's. An agent that waits already holds
 * what comes next too, so its messages keep their order.
 */
export async function holdForRoom(taskId: string, message: HeldMessage, running: boolean): Promise<boolean> {
  if (running || releasing.has(taskId)) {
    return false
  }
  const disk = await freshFloorRefusal()
  const memory = disk === null ? await freshMemoryRefusal() : null
  if (disk === null && memory === null && !(await diskWaits.has(taskId))) {
    return false
  }
  if (disk !== null && message.prompt !== null && fromDelegate()) {
    throw new HttpError(409, disk)
  }
  await hold(taskId, message, disk === null && memory === null ? null : roomNow(disk))
  return true
}

/** Refuses a new agent, a clone or a worktree while a disk is under the floor, for anyone. */
export async function refuseUnderFloor(): Promise<void> {
  const refusal = await freshFloorRefusal()
  if (refusal !== null) {
    throw new HttpError(409, refusal)
  }
}
